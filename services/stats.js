const Game=require('../models/game');
const User=require('../models/user');
const {catalog}=require('./catalog');

const finished={mode:'cutthroat',status:'completed',matchWinnerUserId:{$type:'string',$ne:''}};

function record(){
  return {games:0,wins:0,losses:0,winRate:0,roundsWon:0,streak:0,bestStreak:0};
}

async function history(id,blitzSeconds){
  const modes=Object.fromEntries(['all','quick','blitz','solo','private2','private3','private4'].map(key=>[key,record()]));
  const games=Game.find({...finished,'players.userId':id})
    .select('players.userId players.wins matchWinnerUserId quick practice turnSeconds')
    .sort({lastMoveAt:1,_id:1}).lean().cursor();
  for await(const game of games){
    const mode=game.practice?'solo':game.quick?(game.turnSeconds===blitzSeconds?'blitz':'quick'):'private'+game.players.length;
    const won=game.matchWinnerUserId===id;
    const rounds=game.players.find(p=>p.userId===id).wins||0;
    for(const row of [modes.all,modes[mode]].filter(Boolean)){
      row.games++;
      if(won)row.wins++;
      else row.losses++;
      row.roundsWon+=rounds;
      row.streak=won?row.streak+1:0;
      row.bestStreak=Math.max(row.bestStreak,row.streak);
      row.winRate=Math.round(1000*row.wins/row.games)/10;
    }
  }
  return modes;
}

const LEADERBOARD_CACHE_TTL_MS=30000;
let cachedLeaderboard=null;
let leaderboardExpiresAt=0;
let leaderboardInFlight=null;

async function fetchLeaderboardRows(){
  return Game.aggregate([
    {$match:{...finished,quick:true,practice:{$ne:true}}},
    {$unwind:'$players'},
    {$match:{'players.userId':/^acct-[a-f0-9]{24}$/}},
    {$group:{_id:'$players.userId',games:{$sum:1},wins:{$sum:{$cond:[{$eq:['$matchWinnerUserId','$players.userId']},1,0]}}}},
    {$set:{account:{$toObjectId:{$substrBytes:['$_id',5,24]}}}},
    {$lookup:{from:User.collection.name,localField:'account',foreignField:'_id',as:'profile'}},
    {$unwind:'$profile'},
    {$project:{name:'$profile.displayName',games:1,wins:1}},
    {$sort:{wins:-1,games:1,_id:1}}
  ]);
}

async function leaderboardRows(){
  if(process.env.DOMINO_TEST_MONGO_PORT) return fetchLeaderboardRows();
  const now=Date.now();
  if(cachedLeaderboard && now<leaderboardExpiresAt) return cachedLeaderboard;
  if(!leaderboardInFlight){
    leaderboardInFlight=fetchLeaderboardRows()
      .then(rows=>{
        cachedLeaderboard=rows;
        leaderboardExpiresAt=Date.now()+LEADERBOARD_CACHE_TTL_MS;
        return rows;
      })
      .finally(()=>{ leaderboardInFlight=null; });
  }
  return leaderboardInFlight;
}

async function leaderboard(id,limit){
  const rows=await leaderboardRows();
  const leaders=[];
  let rank=null,place=0;
  for(const [i,row] of rows.entries()){
    const prev=rows[i-1];
    if(!prev || prev.wins!==row.wins || (row.wins && prev.games!==row.games))place=i+1;
    const entry={place,name:row.name,wins:row.wins,games:row.games};
    if(i<limit)leaders.push(entry);
    if(row._id===id)rank=entry;
    if(rank && leaders.length===limit)break;
  }
  return {rank,leaders};
}

module.exports=async function stats(req,res){
  try{
    const {rules}=await catalog();
    const [modes,board]=await Promise.all([history(req.userId,rules.blitzSeconds),leaderboard(req.userId,rules.leaderboardLimit)]);
    res.set('Cache-Control','no-store').json({modes,...board,leaderboardLimit:rules.leaderboardLimit});
  }catch(error){
    console.error('Profile stats failed',error.message);
    res.status(500).json({error:'Unable to load stats.'});
  }
};
