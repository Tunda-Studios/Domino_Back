const Game=require('../models/game');

// Only public actions belong here. Never serialize a player or a hand.
function recap(game,userId){
  const viewer=game.players.findIndex(p=>p.userId===userId);
  const start=game.players[viewer]?.seenMoves||0;
  if(viewer<0 || start>=game.moves.length || game.practice || game.mode!=='cutthroat')return null;
  const moves=game.moves.slice(start).map((move,i)=>{
    const skip=!move.drawn && move.tile?.left==null;
    return {number:start+i+1,round:move.roundNumber,actor:game.players[move.turnIndex].displayName,
      mine:viewer===move.turnIndex,skip,drawn:move.drawn,
      tile:skip||move.drawn?null:[move.tile.left,move.tile.right],side:move.side,
      ends:skip && move.openLeft!=null?[move.openLeft,move.openRight]:undefined};
  });
  return {gameId:String(game._id),through:game.moves.length,moves,
    myTurn:game.status==='in_progress' && game.phase==='playing' && viewer===game.currentTurnIndex &&
      (!game.turnDeadline || game.turnDeadline>new Date())};
}

async function unread(userId){
  const games=await Game.find({
    mode:'cutthroat',
    practice:false,
    'players.userId':userId,
    'moves.0':{$exists:true},
    $expr:{
      $gt:[
        {$size:'$moves'},
        {
          $ifNull:[
            {
              $arrayElemAt:[
                {
                  $map:{
                    input:{
                      $filter:{
                        input:'$players',
                        as:'p',
                        cond:{$eq:['$$p.userId',userId]}
                      }
                    },
                    as:'p',
                    in:'$$p.seenMoves'
                  }
                },
                0
              ]
            },
            0
          ]
        }
      ]
    }
  })
    .select('players.userId players.displayName players.seenMoves mode moves status phase currentTurnIndex turnDeadline')
    .sort({lastMoveAt:-1})
    .limit(50)
    .lean();
  return games.map(g=>recap(g,userId)).filter(Boolean);
}
module.exports={recap,unread};
