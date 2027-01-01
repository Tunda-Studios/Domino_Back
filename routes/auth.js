const crypto=require('node:crypto');
const mongoose=require('mongoose');
const User=require('../models/user');
const router=require('express').Router();
const Game=require('../models/game');
const WalletTransaction=require('../models/walletTransaction');
const gameEvents=require('../events/gameEvents');
const {createRateLimiter}=require('../helpers/rateLimit');
const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
const Session=mongoose.model('LoginSession',new mongoose.Schema({
  version:{type:Number,default:0}, _id:String, user:{type:mongoose.Schema.Types.ObjectId,ref:'User',required:true},
  // Legacy sessions use MongoDB TTL. A remembered device has a separate
  // revocable credential and only its rotating access token expires.
  expires:{type:Date,expires:0},
  accessHash:{type:String,unique:true,sparse:true},accessUntil:Date
}));
const limit=createRateLimiter({windowMs:600000,max:30,message:'Try again later.'});
function defaultPreferences(pref={}){
  return {
    avatar:Number.isInteger(pref.avatar)&&pref.avatar>=0&&pref.avatar<=3?pref.avatar:0,
    highlightMoves:pref.highlightMoves!==false,
    showFinishers:pref.showFinishers!==false,
    showPlacements:pref.showPlacements??(pref.showFinishers!==false),
    dailyReminders:pref.dailyReminders!==false,
    soundEnabled:pref.soundEnabled!==false
  };
}
function profile(user) {
  return {id:'acct-'+user._id,displayName:user.displayName,email:user.email,
    linked:user.providers.map(p=>p.provider),preferences:defaultPreferences(user.preferences)};
}
const SESSION_CACHE_TTL_MS=5000;
const SESSION_CACHE_MAX=2000;
const sessionCache=new Map();
function invalidateSession(sessionId){
  if(!sessionId)return;
  sessionCache.delete(sessionId);
  for(const [key,entry] of sessionCache)if(entry.session._id===sessionId)sessionCache.delete(key);
}
function invalidateUserSessions(objectId){
  const target=String(objectId);
  for(const [k,v] of sessionCache) if(v.userId===target) sessionCache.delete(k);
}
function cacheSession(id,session,now=Date.now()){
  if(sessionCache.size>=SESSION_CACHE_MAX){
    for(const [k,v] of sessionCache) if(v.expiresAt<=now) sessionCache.delete(k);
    if(sessionCache.size>=SESSION_CACHE_MAX) sessionCache.delete(sessionCache.keys().next().value);
  }
  sessionCache.set(id,{session,userId:String(session.user._id),expiresAt:now+SESSION_CACHE_TTL_MS});
}
async function resolve(header) {
  if(!/^Bearer sess_[a-f0-9]{64}$/.test(header||'')) return null;
  const id=digest(header.slice(7));
  const now=Date.now();
  const cached=sessionCache.get(id);
  if(cached){
    if(now<cached.expiresAt){
      const {session}=cached;
      if(new Date(session.accessUntil??session.expires).getTime()<=now){
        sessionCache.delete(id);
        return null;
      }
      if(session.user.bannedUntil && new Date(session.user.bannedUntil).getTime()>now){
        sessionCache.delete(id);
        return null;
      }
      return session;
    }
    sessionCache.delete(id);
  }
  const session=await Session.findOne({$or:[
    {_id:id,expires:{$gt:new Date(now)}},
    {accessHash:id,accessUntil:{$gt:new Date(now)}}
  ]})
    .populate('user','displayName email providers isVerified sessionVersion preferences bannedUntil mutedUntil')
    .lean();
  if(!session?.user?.isVerified || session.version!==session.user.sessionVersion) return null;
  if(session.user.bannedUntil && new Date(session.user.bannedUntil).getTime()>now) return null;
  session.id=session._id;
  cacheSession(id,session,now);
  return session;
}
async function identify(req,res,next) {
  const header=req.get('authorization');
  if(header?.startsWith('Bearer sess_')){
    const session=await resolve(header);
    if(!session?.user) return res.sendStatus(401);
    req.sessionId=session.id;
    req.profile=profile(session.user);
    req.userId=req.profile.id;
  } else if(req.userId?.startsWith('acct-')) return res.sendStatus(401);
  next();
}
async function issue(user,res,remember=false,device=null){
  const token='sess_'+crypto.randomBytes(32).toString('hex');
  const hash=digest(token);
  const expires=new Date(Date.now()+7*86400000);
  const player=profile(user);
  const [last,recaps]=await Promise.all([
    Game.findOne({'players.userId':player.id,mode:'cutthroat',status:{$in:['waiting','in_progress']},
      $or:[{turnDeadline:null},{turnDeadline:{$gt:new Date()}}]}).sort({updatedAt:-1}).select('_id').lean(),
    require('../services/recap').unread(player.id)
  ]);
  let deviceToken;
  if(device){
    // Never recreate a device after concurrent sign-out or password reset.
    const result=await Session.updateOne({_id:device._id,version:user.sessionVersion,accessHash:device.accessHash},
      {$set:{accessHash:hash,accessUntil:expires}});
    if(!result.matchedCount)return res.sendStatus(409);
    invalidateSession(device._id);
  }else if(remember){
    deviceToken='device_'+crypto.randomBytes(32).toString('hex');
    await Session.create({_id:digest(deviceToken),user:user._id,version:user.sessionVersion,
      accessHash:hash,accessUntil:expires});
  }else{
    await Session.create({_id:hash,user:user._id,version:user.sessionVersion,expires});
  }
  res.set('Cache-Control','no-store').json({token,deviceToken,player,gameId:last?._id?String(last._id):undefined,recaps});
}
const mail=require('../services/accountMail');
const bcrypt=require('bcryptjs');
const DUMMY_HASH='$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';
const validator=require('validator');
const validToken=t=>typeof t==='string' && /^[a-f0-9]{64}$/.test(t);
const invalid='This link is invalid or expired. Request another link in Dominos Cut-Throat.';
function page(res,status,title,message,token){
  const form=token?`<form method="post" action="/api/auth/reset-password/${token}">
    <label>New password<input type="password" name="password" minlength="12" autocomplete="new-password" required></label>
    <label>Confirm password<input type="password" name="confirmPassword" minlength="12" autocomplete="new-password" required></label>
    <button>Reset password</button></form>`:'';
  return res.status(status).type('html').send(`<!doctype html><html lang="en"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>Dominos Cut-Throat | ${title}</title>
    <style>body{background:#082429;color:#f9f4e8;font:18px/1.5 system-ui;margin:8vh auto;width:min(90%,440px)}
    main{background:#103b3d;padding:8%;border:1px solid #ffce6f;border-radius:18px}
    strong{color:#ffce6f;letter-spacing:.04em}h1{font-size:1.6em}
    input,button{box-sizing:border-box;padding:14px;width:100%;margin:6px 0 20px;font:inherit;border:0;border-radius:9px}
    button{background:#ffce6f;color:#082429;font-weight:bold;cursor:pointer}</style>
    <main><strong>Dominos Cut-Throat</strong><h1>${title}</h1><p>${message}</p>${form}</main></html>`);
}
router.use((req,res,next)=>{
  res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer',
    'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'"});
  next();
});
async function sendLink(user,reset){
  const raw=reset?user.getResetPasswordToken():user.generateVerificationToken();
  const key=reset?'passwordResetToken':'verificationToken';
  const expiry=reset?'passwordResetExpires':'verificationTokenExpire';
  const filter={_id:user._id};
  if(!reset) filter.isVerified=false;
  const result=await User.updateOne(filter,{$set:{[key]:user[key],[expiry]:user[expiry]}});
  if(!result.modifiedCount)throw new Error('Account unavailable for email verification');
  await mail.deliver(user.email,reset?'reset-password':'verify-email',raw);
}
router.post(['/forgot-password','/resend-verification'],limit,async(req,res)=>{
  const address=typeof req.body?.email==='string'?req.body.email.trim().toLowerCase():'';
  if(!validator.isEmail(address))return res.status(400).json({error:'Enter your email address.'});
  const reset=req.path==='/forgot-password';
  // Mask normal lookup and SMTP latency even when no email should be sent.
  const minimumDelay=new Promise(resolve=>setTimeout(resolve,2000));
  let unavailable=false;
  try {
    const user=await User.findOne({email:address});
    if(user && (reset||!user.isVerified))await sendLink(user,reset);
    else await mail.checkAvailability();
  } catch(err){
    console.error('Dominos Cut-Throat email delivery failed:',err?.code||'unknown');
    // Never disclose mailbox-specific SMTP rejections to unauthenticated callers.
    unavailable=err?.command!=='RCPT TO' && !err?.rejected?.length;
  }
  await minimumDelay;
  if(unavailable)return res.status(503).json({error:'Email unavailable. Please try again later.'});
  res.json({message:reset?'If registered, check your inbox or spam for a reset link.':
    'If verification is pending, check your inbox or spam for a new link.'});
});
router.get(['/verify-email','/verify-email/:token'],limit,async(req,res)=>{
  const token=req.params.token||req.query.token;
  const user=validToken(token) && await User.findOneAndUpdate({isVerified:false,
    verificationToken:digest(token),verificationTokenExpire:{$gt:new Date()}},
    {$set:{isVerified:true},$unset:{verificationToken:1,verificationTokenExpire:1}});
  return user?page(res,200,'Email verified','Return to Dominos Cut-Throat and sign in.'):page(res,400,'Verification failed',invalid);
});
router.get('/reset-password/:token',limit,async(req,res)=>{
  const token=req.params.token;
  const valid=validToken(token)&&await User.exists({passwordResetToken:digest(token),passwordResetExpires:{$gt:new Date()}});
  return valid?page(res,200,'Reset password','Use at least 12 characters.',token):page(res,400,'Reset unavailable',invalid);
});
router.post(['/reset-password','/reset-password/:token'],limit,require('express').urlencoded({extended:false,limit:'4kb'}),async(req,res)=>{
  const {password,confirmPassword}=req.body||{};
  const token=req.params.token||req.body?.token;
  const reply=(status,message,retry=false)=>req.is('application/json')?
    res.status(status).json(status===200?{message}:{error:message}):
    page(res,status,status===200?'Password updated':'Reset password',message,retry?token:null);
  if(!validToken(token))return reply(400,invalid);
  if(typeof password!=='string'||password.length<12||Buffer.byteLength(password)>72||password!==confirmPassword)
    return reply(400,'Enter matching passwords with at least 12 characters and at most 72 bytes.',true);
  const hash=await bcrypt.hash(password,10);
  const user=await User.findOneAndUpdate({passwordResetToken:digest(token),passwordResetExpires:{$gt:new Date()}},
    {$set:{password:hash},$inc:{sessionVersion:1},$unset:{passwordResetToken:1,passwordResetExpires:1}});
  if(!user)return reply(400,invalid);
  await Session.deleteMany({user:user._id});
  invalidateUserSessions(user._id);
  gameEvents.emit('revokeUser','acct-'+user._id);
  return reply(200,'Return to Dominos Cut-Throat and sign in with your new password.');
});

router.post(['/register','/login'],limit,async(req,res)=>{
  const {email,password,displayName}=req.body||{};
  if(typeof email!=='string'||typeof password!=='string'||!password||Buffer.byteLength(password)>72||email.length>254)
    return res.status(400).json({error:'Check email and password length.'});
  const address=email.trim().toLowerCase();
  if(req.path==='/register'){
    const name=typeof displayName==='string' ? displayName.trim().normalize('NFC') : '';
    if(password.length<12 || !User.validName(name))
      return res.status(400).json({error:'Use a 2-16 character name and a password of at least 12 characters.'});
    try {
      await User.init();
      if((await User.byName(name)).length)return res.status(409).json({error:'That username is taken. Choose another.'});
      const user=await User.create({email:address,password,displayName:name,nameClaimed:true,username:crypto.randomUUID()});
      try {await sendLink(user,false);}
      catch(err) {
        console.error('Dominos Cut-Throat verification email failed:',err?.code||'unknown');
        return res.status(503).json({verificationEmailFailed:true,error:'Email unavailable. Use Resend verification to try again.'});
      }
      return res.status(202).json({message:'Check your email to activate your account, then sign in.'});
    } catch(e){
      if(e.code===11000 && e.keyPattern?.displayName)return res.status(409).json({error:'That username is taken. Choose another.'});
      if(e.code!==11000 && e.name!=='ValidationError') throw e;
      return res.status(400).json({error:'Check email or sign in to your existing account.'});
    }
  }
  const user=await User.findOne({email:address}).select('+password');
  const passwordValid=user ? await user.comparePassword(password) : (await bcrypt.compare(password,DUMMY_HASH),false);
  if(!user || !passwordValid) return res.status(401).json({error:'Invalid email or password.'});
  if(!user.isVerified)return res.status(403).json({error:'Verify your email before signing in. You can request a new link.'});
  if(user.bannedUntil && user.bannedUntil>new Date()) return res.status(403).json({error:'This account is temporarily suspended.'});
  return issue(user,res,req.body?.rememberDevice===true);
});
router.post('/resume',limit,async(req,res)=>{
  const header=req.get('authorization');
  if(!/^Device device_[a-f0-9]{64}$/.test(header||''))return res.sendStatus(401);
  const device=await Session.findOne({_id:digest(header.slice(7)),accessHash:{$exists:true}})
    .populate('user','displayName email providers isVerified sessionVersion preferences bannedUntil').lean();
  const user=device?.user;
  if(!user?.isVerified || user.sessionVersion!==device.version)return res.sendStatus(401);
  if(user.bannedUntil && new Date(user.bannedUntil)>new Date())return res.sendStatus(403);
  return issue(user,res,false,device);
});
router.use(identify,(req,res,next)=>req.profile?next():res.sendStatus(401));
router.get('/me',(req,res)=>res.json(req.profile));
router.post('/preferences',async(req,res)=>{
  const body=req.body||{};
  const update={};
  if(body.avatar!==undefined){
    if(!Number.isInteger(body.avatar)||body.avatar<0||body.avatar>3)return res.status(400).json({error:'Invalid avatar.'});
    update['preferences.avatar']=body.avatar;
  }
  for(const key of ['highlightMoves','showFinishers','showPlacements','dailyReminders','soundEnabled']){
    if(body[key]!==undefined){
      if(typeof body[key]!=='boolean')return res.status(400).json({error:'Invalid preference value.'});
      update['preferences.'+key]=body[key];
    }
  }
  if(!Object.keys(update).length) return res.json({preferences:req.profile.preferences});
  // Capture the previous combined preference before a partial finisher edit.
  if(body.showFinishers!==undefined && body.showPlacements===undefined)
    update['preferences.showPlacements']={$ifNull:['$preferences.showPlacements',{$ifNull:['$preferences.showFinishers',true]}]};
  const user=await User.findByIdAndUpdate(req.userId.slice(5),[{$set:update}],{new:true,projection:{preferences:1}}).lean();
  if(!user) return res.sendStatus(404);
  invalidateUserSessions(req.userId.slice(5));
  res.json({preferences:defaultPreferences(user.preferences)});
});
router.post('/push-token',async(req,res)=>{
  const token=typeof req.body?.token==='string'?req.body.token.trim():'';
  const platform=['android','ios','web','desktop'].includes(req.body?.platform)?req.body.platform:'android';
  if(!token || token.length>512) return res.status(400).json({error:'Invalid push token.'});
  const userId=req.userId.slice(5);
  await User.updateOne({_id:userId},{$pull:{pushTokens:{token}}});
  await User.updateOne({_id:userId},{$push:{pushTokens:{$each:[{token,platform,updatedAt:new Date()}],$slice:-5}}});
  res.sendStatus(204);
});
async function blockedList(objectId){
  const user=await User.findById(objectId,'blockedUsers').lean();
  const ids=(user?.blockedUsers||[])
    .filter(entry=>typeof entry==='string'&&/^acct-[a-f\d]{24}$/i.test(entry))
    .map(entry=>entry.slice(5));
  if(!ids.length) return [];
  const people=await User.find({_id:{$in:ids}},'displayName').lean();
  return people.map(u=>({id:'acct-'+u._id,displayName:u.displayName}));
}
router.get('/blocked',async(req,res)=>{
  res.json({blocked:await blockedList(req.userId.slice(5))});
});
router.post('/unblock',async(req,res)=>{
  const target=req.body?.userId;
  if(typeof target!=='string'||!/^acct-[a-f\d]{24}$/i.test(target))
    return res.status(400).json({error:'Invalid player ID.'});
  const objectId=req.userId.slice(5);
  await User.updateOne({_id:objectId},{$pull:{blockedUsers:target}});
  res.json({blocked:await blockedList(objectId)});
});
async function deleteUserAccount(objectId){
  const acctId='acct-'+objectId;
  await Promise.all([
    Session.deleteMany({user:objectId}),
    mongoose.connection.collection('friendships').deleteMany({members:acctId}),
    mongoose.connection.collection('finisherinventories').deleteOne({_id:acctId}),
    WalletTransaction.deleteMany({userId:acctId}),
    User.updateMany({blockedUsers:acctId},{$pull:{blockedUsers:acctId}}),
    User.deleteOne({_id:objectId})
  ]);
  invalidateUserSessions(objectId);
  gameEvents.emit('revokeUser',acctId);
  require('./finishers').invalidateStyle?.(acctId);
}
router.post('/delete-account',limit,async(req,res)=>{
  const password=typeof req.body?.password==='string'?req.body.password:'';
  if(!password || Buffer.byteLength(password)>72) return res.status(400).json({error:'Enter your password to confirm deletion.'});
  const objectId=req.userId.slice(5);
  const user=await User.findById(objectId).select('+password');
  const passwordValid=user ? await user.comparePassword(password) : (await bcrypt.compare(password,DUMMY_HASH),false);
  if(!user || !passwordValid) return res.status(401).json({error:'Invalid password.'});
  await deleteUserAccount(user._id);
  res.sendStatus(204);
});
router.post('/logout',async(req,res)=>{
  await Session.deleteOne({_id:req.sessionId});
  invalidateSession(req.sessionId);
  gameEvents.emit('revokeUser',req.userId);
  res.sendStatus(204);
});
router.use((error,req,res,next)=>res.status(500).json({error:'Account service unavailable.'}));
module.exports={router,identify,resolve,deleteUserAccount,DUMMY_HASH};
