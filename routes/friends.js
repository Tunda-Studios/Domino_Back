const router=require('express').Router();
const crypto=require('node:crypto');
const mongoose=require('mongoose');
const User=require('../models/user');
const Game=require('../models/game');
const {createRateLimiter}=require('../helpers/rateLimit');
const friendsLimiter=createRateLimiter({windowMs:600000,max:30,keyFn:req=>req.userId||req.ip});

// One document per pair makes acceptance and removal mutual.
const friendshipSchema=new mongoose.Schema({
  _id:String,members:[String],sender:String,
  accepted:{type:Boolean,default:false},inviter:String,room:String
},{timestamps:true});
friendshipSchema.index({members:1,updatedAt:-1});
const Friendship=mongoose.model('Friendship',friendshipSchema);
router.use((req,res,next)=>req.profile?next():res.sendStatus(401));

async function friendCode(id){
  let user=await User.findById(id,'friendCode').lean();
  if(!user.friendCode){
    await User.updateOne({_id:id,friendCode:{$exists:false}},
      {$set:{friendCode:crypto.randomBytes(6).toString('hex').toUpperCase()}});
    user=await User.findById(id,'friendCode').lean();
  }
  return user.friendCode;
}
const lobby={quick:{$ne:true},mode:'cutthroat',practice:false,status:'waiting'};
async function list(me){
  const id=me.slice(5);
  const [code,links]=await Promise.all([friendCode(id),Friendship.find({members:me}).sort({updatedAt:-1}).lean()]);
  const peers=links.map(link=>link.members.find(m=>m!==me));
  const accepted=peers.filter((_,i)=>links[i].accepted);
  const [people,rooms]=await Promise.all([
    peers.length ? User.find({_id:{$in:peers.map(p=>p.slice(5))}},'displayName friendCode').lean() : [],
    Game.find({...lobby,'players.userId':{$in:[me,...accepted]}})
      .select('players.userId ownerUserId turnSeconds maxPlayers').sort({_id:-1}).lean()
  ]);
  const seated=(room,user)=>room.players.some(p=>p.userId===user);
  const entries=[];
  for(const [i,link] of links.entries()){
    const peer=peers[i],user=people.find(p=>'acct-'+p._id===peer);
    if(!user)continue;
    const entry={name:user.displayName,code:user.friendCode,
      status:link.accepted?'friend':link.sender===me?'sent':'request'};
    if(link.accepted){
      entry.shared=rooms.filter(r=>seated(r,me)&&seated(r,peer)).map(r=>String(r._id));
      const invite=rooms.find(r=>String(r._id)===link.room && r.players.length<r.maxPlayers &&
        seated(r,link.inviter) && !seated(r,link.inviter===me?peer:me));
      const room=(invite && link.inviter===peer?invite:null)||
        rooms.find(r=>seated(r,peer) && r.players.length<r.maxPlayers && !seated(r,me));
      if(room)Object.assign(entry,{room:String(room._id),capacity:room.maxPlayers,seats:room.players.length,seconds:room.turnSeconds});
      if(invite && link.inviter===peer) entry.invited=true;
      if(invite && link.inviter===me) entry.sentRoom=link.room;
    }
    entries.push(entry);
  }
  const group=rooms.find(r=>seated(r,me));
  return {code,entries,group:group?String(group._id):null};
}
router.get('/',async(req,res)=>res.json(await list(req.userId)));
router.post('/',friendsLimiter,async(req,res)=>{
  const me=req.userId;
  const {action,room}=req.body||{};
  const code=typeof req.body?.code==='string'?req.body.code.trim().toUpperCase():'';
  const fail=error=>res.status(409).json({error});
  let peer;
  if(action==='request' && req.body.username!=null){
    if(code)return fail('Choose either username or friend code.');
    const name=typeof req.body.username==='string'?req.body.username.trim().normalize('NFC'):'';
    if(!User.validName(name))return fail('Enter a valid 2-16 character username.');
    const matches=await User.byName(name);
    if(matches.length>1)return fail('Several players share this name. Use their friend code.');
    peer=matches[0];
    if(!peer?.isVerified)return fail('Username not found.');
  }else{
    if(!/^[A-F0-9]{12}$/.test(code))return fail('Enter a 12-character friend code.');
    peer=await User.findOne({friendCode:code,isVerified:true},'_id').lean();
    if(!peer)return fail('Friend code not found.');
  }
  const other='acct-'+peer._id;
  if(other===me)return fail('Choose another player.');
  const members=[me,other].sort(),_id=members.join(':');
  if(action==='request'){
    if(await User.exists({$or:[{_id:me.slice(5),blockedUsers:other},{_id:peer._id,blockedUsers:me}]}))
      return fail('Cannot interact with this player.');
    await friendCode(me.slice(5));
    try {await Friendship.create({_id,members,sender:me});}
    catch(e){if(e.code===11000)return fail('Already friends or a request is pending.');throw e;}
  }else if(action==='accept'){
    const result=await Friendship.updateOne({_id,sender:other,accepted:false},{$set:{accepted:true}});
    if(!result.modifiedCount)return fail('Request no longer available.');
  }else if(action==='remove'||action==='cancel'){
    await Friendship.deleteOne({_id,accepted:action==='remove'});
  }else if(action==='invite'){
    if(await User.exists({$or:[{_id:me.slice(5),blockedUsers:other},{_id:peer._id,blockedUsers:me}]}))
      return fail('Cannot interact with this player.');
    if(typeof room!=='string'||!/^[a-f\d]{24}$/i.test(room))return fail('Select a waiting room.');
    const game=await Game.findOne({...lobby,_id:room,'players.userId':me},'players.userId maxPlayers').lean();
    if(!game||game.players.length>=game.maxPlayers)return fail('Room full or no longer waiting.');
    if(game.players.some(p=>p.userId===other))return fail('Already in your group.');
    const update=await Friendship.updateOne({_id,accepted:true},{$set:{room,inviter:me}});
    if(!update.matchedCount)return fail('Only friends can receive invites.');
  }else if(action==='decline'){
    await Friendship.updateOne({_id,accepted:true,inviter:other,room:typeof room==='string'&&/^[a-f\d]{24}$/i.test(room)?room:''},
      {$unset:{room:1,inviter:1}});
  }else return res.sendStatus(400);
  res.json(await list(me));
});
module.exports=router;
