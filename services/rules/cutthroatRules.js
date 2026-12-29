const rules = require('../gameRules');

const DEFAULT_MAX_PIP = 6;
const DEFAULT_HAND_SIZE = 7;
const DEFAULT_TARGET_WINS = 6;
const toTile = ([left,right]) => ({left,right});

function fits(game, tile, end) {
  if (!game.board.length) return !!game.lastRoundWinnerUserId || (tile.left === (game.openingLeft??6) && tile.right === (game.openingRight??6));
  const value = end === 'left' ? game.leftEnd : game.rightEnd;
  return tile.left === value || tile.right === value;
}

function pick(game, player) {
  let best = null;
  for (const t of player.hand) {
    const end = fits(game,t,'left') ? 'left' : fits(game,t,'right') ? 'right' : null;
    if (end && (!best || t.left+t.right > best.tile[0]+best.tile[1])) {
      best = {tile:[t.left,t.right],end};
    }
  }
  return best;
}

module.exports = {
  pick,
  initMatch(game, ruleConfig) {
    game.targetWins = ruleConfig?.targetWins ?? DEFAULT_TARGET_WINS;
    game.roundNumber = 0;
    game.lastRoundWinnerUserId = undefined;
    game.matchWinnerUserId = undefined;
    game.sixedPlayerIds = [];
    game._roundWinnerUserId = undefined;
    game._roundWinnerReason = undefined;
  },
//Round Setup 

 // Each time a new round starts
  initRound(game, ruleConfig) {
    const maxPip = ruleConfig?.maxPip ?? DEFAULT_MAX_PIP;
    const handSize = ruleConfig?.handSize ?? rules.defaultHandSize('cutthroat') ?? DEFAULT_HAND_SIZE;
    const deck = rules.shuffle(rules.createDeck(maxPip));
    const { hands, boneyard } = rules.deal(deck, game.players.length, handSize);

    let skins = null;
    let skinIdx = 0;
    if (game.matchRule === 'teams') {
      const skinPool = [];
      for (let seat = 0; seat < 4; seat++) {
        for (let k = 0; k < 7; k++) skinPool.push(seat);
      }
      skins = rules.shuffle(skinPool);
    }
    const makeTile = (pair) => (skins ? { left: pair[0], right: pair[1], skin: skins[skinIdx++ % skins.length] } : toTile(pair));

    game.players.forEach((p, i) => {
      p.hand = hands[i].map(makeTile);
    });

    game.boneyard = boneyard.map(makeTile);
    game.board = [];

    game.leftEnd = game.rightEnd = null;
    game.phase = 'playing';
    game.roundNumber++;
    // The highest dealt double opens. Without doubles, use pip total then high end.
    game.openingLeft=game.openingRight=undefined;
    if(game.lastRoundWinnerUserId){
      game.currentTurnIndex=game.players.findIndex(p=>p.userId===game.lastRoundWinnerUserId);
    }else{
      const pipBase=maxPip+1;
      const doubleBase=Math.max(100,2*pipBase*pipBase);
      let best=-1;
      game.players.forEach((p,i)=>{
        for(const t of p.hand){
          const rank=t.left===t.right?doubleBase+t.left:pipBase*(t.left+t.right)+t.right;
          if(rank<=best)continue;
          best=rank;
          game.currentTurnIndex=i;
          game.openingLeft=t.left;
          game.openingRight=t.right;
        }
      });
    }
    if (game.currentTurnIndex < 0) throw new Error('No starting player');
    game.status = 'in_progress';

    // clear temp round stuff
    game._roundWinnerUserId = undefined;
    game._roundWinnerReason = undefined;
  },

  // Apply a single move
  // move: { userId, tile: [a,b] | null (pass), end: "left" | "right" }
  handleMove(game, { userId, tile, end }) {
    if (game.status !== 'in_progress' || game.phase !== 'playing') {
      throw new Error('Game not in progress');
    }

    const currentPlayer = game.players[game.currentTurnIndex];
    if (currentPlayer.userId !== userId) {
      throw new Error('Not your turn');
    }

    // PASS / blocked (no tile)
    if (tile === null) {
      if(game.boneyard.length) throw Error('Draw before passing');
      if (pick(game,currentPlayer)) throw new Error('Cannot pass with a playable tile');
      game.currentTurnIndex =
        (game.currentTurnIndex + 1) % game.players.length;
      return;
    }

    if (!Array.isArray(tile) || tile.length !== 2 || !['left','right'].includes(end))
      throw new Error('Expected a tile and left or right');
    const index = currentPlayer.hand.findIndex(t => t.left === tile[0] && t.right === tile[1]);
    if (index < 0) throw new Error('Tile not in hand');
    const card = currentPlayer.hand[index];
    if (!fits(game, card, end)) throw new Error('Invalid placement');

    let [left,right] = tile;
    const prepend = end === 'left';
    if (game.board.length && (prepend ? right !== game.leftEnd : left !== game.rightEnd))
      [left,right] = [right,left];
    const placed = {left,right,...(card.skin != null ? { skin: card.skin } : {}),playedBy:userId,side:end};
    if (prepend) game.board.unshift(placed);
    else game.board.push(placed);
    game.leftEnd = game.board[0].left;
    game.rightEnd = game.board[game.board.length-1].right;
    currentPlayer.hand.splice(index,1);

    // BREAK OUT (no tiles left) → instant round winner
    if (currentPlayer.hand.length === 0) {
      game._roundWinnerUserId = currentPlayer.userId;
      game._roundWinnerReason = 'breakout';
      return;
    }

    // otherwise, next turn
    game.currentTurnIndex =
      (game.currentTurnIndex + 1) % game.players.length;
  },

  // Check if the round is over (breakout or lock)
  checkRoundOver(game) {
    // Case 1: someone already won by breakout
    if (game._roundWinnerUserId && game._roundWinnerReason === 'breakout') {
      return {
        isOver: true,
        winnerUserId: game._roundWinnerUserId,
        reason: 'breakout',
      };
    }

    // Case 2: check for lock (no one can play)
    const anyPlayable = game.players.some(p => pick(game,p));

    if (!anyPlayable && !game.boneyard.length) {
      if (game.matchRule === 'teams') {
        let lowestSum = Infinity;
        let lowestIndices = [];

        game.players.forEach((p, i) => {
          const sum = p.hand.reduce((acc, t) => acc + t.left + t.right, 0);
          if (sum < lowestSum) {
            lowestSum = sum;
            lowestIndices = [i];
          } else if (sum === lowestSum) {
            lowestIndices.push(i);
          }
        });

        const winningTeam = lowestIndices[0] % 2;
        const sameTeamOnly = lowestIndices.every((i) => i % 2 === winningTeam);

        if (sameTeamOnly) {
          const winner = game.players[lowestIndices[0]];
          game._roundWinnerUserId = winner.userId;
          game._roundWinnerReason = 'lock-valid';
          return {
            isOver: true,
            winnerUserId: winner.userId,
            reason: 'lock-valid',
          };
        } else {
          game._roundWinnerUserId = null;
          game._roundWinnerReason = 'lock-void';
          return {
            isOver: true,
            winnerUserId: null,
            reason: 'lock-void',
          };
        }
      }

      // LOCK: find lowest pip total
      let lowestSum = Infinity;
      let lowestPlayer = null;

      for (const p of game.players) {
        const sum = p.hand.reduce((acc, t) => acc + t.left + t.right, 0);
        if (sum < lowestSum) {
          lowestSum = sum;
          lowestPlayer = p;
        }
      }

      const hasPriorWins = (lowestPlayer.wins || 0) > 0;

      if (hasPriorWins) {
        // lock-valid: lowest hand & they already had at least 1 win
        game._roundWinnerUserId = lowestPlayer.userId;
        game._roundWinnerReason = 'lock-valid';
        return {
          isOver: true,
          winnerUserId: lowestPlayer.userId,
          reason: 'lock-valid',
        };
      } else {
        // lock-void: lowest player has 0 wins → no point awarded
        game._roundWinnerUserId = null;
        game._roundWinnerReason = 'lock-void';
        return {
          isOver: true,
          winnerUserId: null,
          reason: 'lock-void',
        };
      }
    }

    // Round not finished
    return { isOver: false };
  },

  // Called once after each round ends
  // Decides: update wins? match finished? who starts next?
  checkMatchOver(game) {
    const reason = game._roundWinnerReason;

    // If no result stored, nothing to do
    if (typeof reason === 'undefined') {
      return { isOver: false };
    }

    // CASE A: lock-void → no winner, next round double six again
    if (reason === 'lock-void') {
      game.lastRoundWinnerUserId = undefined;
      game._roundWinnerUserId = undefined;
      game._roundWinnerReason = undefined;
      return { isOver: false };
    }

    // CASE B: breakout or lock-valid → real winner
    const winnerUserId = game._roundWinnerUserId;
    const winner = game.players.find((p) => p.userId === winnerUserId);
    if (!winner) {
      // should not happen, but be safe
      game._roundWinnerUserId = undefined;
      game._roundWinnerReason = undefined;
      return { isOver: false };
    }

    if (game.matchRule === 'teams') {
      const winnerIndex = game.players.findIndex((p) => p.userId === winnerUserId);
      if (winnerIndex < 0) {
        game._roundWinnerUserId = undefined;
        game._roundWinnerReason = undefined;
        return { isOver: false };
      }
      const winnerTeam = winnerIndex % 2;
      game.players.forEach((p, i) => {
        if (i % 2 === winnerTeam) {
          p.wins = (p.wins || 0) + 1;
        }
      });

      game.lastRoundWinnerUserId = winner.userId;
      game._roundWinnerUserId = undefined;
      game._roundWinnerReason = undefined;

      if (winner.wins >= (game.targetWins || 6)) {
        const sixed = game.players
          .filter((p) => (p.wins || 0) === 0)
          .map((p) => p.userId);

        game.matchWinnerUserId = winner.userId;
        game.sixedPlayerIds = sixed;

        return {
          isOver: true,
          winnerUserId: winner.userId,
          sixedPlayerIds: sixed,
          reason: 'teams-first-to-6',
        };
      }

      return { isOver: false };
    }

    // Give them a win
    winner.wins = (winner.wins || 0) + 1;

    // They start next round
    game.lastRoundWinnerUserId = winner.userId;

    // Clear round temp
    game._roundWinnerUserId = undefined;
    game._roundWinnerReason = undefined;

    // Check if match is over (first to targetWins)
    if (winner.wins >= (game.targetWins || 6)) {
      const sixed = game.players
        .filter((p) => (p.wins || 0) === 0)
        .map((p) => p.userId);

      game.matchWinnerUserId = winner.userId;
      game.sixedPlayerIds = sixed;

      return {
        isOver: true,
        winnerUserId: winner.userId,
        sixedPlayerIds: sixed,
        reason: 'first-to-6',
      };
    }

    // Cutthroat (Breakout-or-Six): if every player has broken out, match ends immediately
    if (game.matchRule === 'cutthroat' && game.players.length > 0 && game.players.every((p) => (p.wins || 0) >= 1)) {
      let topPlayer = winner;
      for (const p of game.players) {
        if ((p.wins || 0) > (topPlayer.wins || 0)) {
          topPlayer = p;
        }
      }

      game.matchWinnerUserId = topPlayer.userId;
      game.sixedPlayerIds = [];

      return {
        isOver: true,
        winnerUserId: topPlayer.userId,
        sixedPlayerIds: [],
        reason: 'all-breakout',
      };
    }

    // Match continues
    return { isOver: false };
  },
};
