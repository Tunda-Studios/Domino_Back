const mongoose = require('mongoose');

const PlayerSchema = new mongoose.Schema({
  userId: { type: String, required: true }, // later: real User._id
  displayName: { type: String, required: true },
  hand: [{ 
    left: Number,
    right: Number,
    skin: Number
  }], 

  seenMoves: {type:Number,default:0},
  earnedCoins: Number,
  wins: { type: Number, default: 0 },      // how many rounds this player has won
  points: { type: Number, default: 0 },    // for 150 or points modes later
  isActive: { type: Boolean, default: true },
}, { _id: false });

const GameSchema = new mongoose.Schema({ 
    mode: {
        type: String,
         enum: ['cutthroat', 'draw', 'points150'],
         default: 'cutthroat'
    },
    matchRule: {
        type: String,
        enum: ['first_to_6', 'cutthroat', 'teams'],
        default: 'first_to_6'
    },
    status: {
        type: String,
         enum: ['waiting', 'in_progress', 'completed'],
         default: 'waiting',
        },
    phase:{
      type: String,
      enum: ['dealing', 'playing', 'round_end',],
      default: 'playing'
    },
    
    leftEnd: {type: Number, default: null},
    rightEnd: {type: Number, default: null},

    board: [{
      left: Number,
      right: Number,
      skin: Number,
      playedBy: String,
      side: {type: String, enum: ['left', 'right']}
    }
    ],
    quick:{type:Boolean,default:false},
    queueKey:{type:String,unique:true,sparse:true},
    openingLeft:Number,openingRight:Number,
    turnSeconds:{type:Number,default:86400},
    turnDeadline:Date,
    practice: {type:Boolean, default:false},
    ownerUserId: { type: String, required: true },
    players: { type: [PlayerSchema], default: [] },
    maxPlayers: { type: Number, default: 4 },

    currentTurnIndex: { type: Number, default: 0 },
    //board: { type: [[Number]], default: [] },   // placed tiles in order
    boneyard: [{
      left: Number,
      right: Number,
      skin: Number
    }],// remaining tiles

   
    lastReward: Number, lastBonus: Number,
    roundNumber: { type: Number, default: 0 },
    targetWins: { type: Number, default: 6 },  // for cutthroat “6ix”

    matchWinnerUserId: { type: String },
    sixedPlayerIds: { type: [String], default: [] },
    lastRoundWinnerUserId: { type: String },
    
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now },

    moves: [
      {
        userId: String,
        tile: {
          left: Number,
          right: Number
        },
        side: {type: String, enum: ['left', 'right']},
        turnIndex: Number,
        drawn: Number,
        openLeft: Number, openRight: Number,
        roundNumber: Number,
        createdAt: { type: Date, default: Date.now }
      }
    ],
    chat: {type:[{seat:Number,name:String,text:String}],select:false,default:undefined},
    nudge: {
      seq: { type: Number, default: 0 },
      fromUserId: String,
      fromName: String,
      targetUserId: String,
      targetName: String,
      moveCount: { type: Number, default: -1 },
      at: Date,
      byUsers: { type: [String], default: [] }
    },
    // for inbox ordering / metadata
    lastMoveAt: { type: Date, default: Date.now },

}, { timestamps: true, optimisticConcurrency: true } );

GameSchema.index({ 'players.userId': 1, updatedAt: -1 });
GameSchema.index({ 'players.userId': 1, lastMoveAt: -1 });
GameSchema.index({ 'players.userId': 1, status: 1, updatedAt: -1 });
GameSchema.index({ mode: 1, status: 1, quick: 1, practice: 1 }, { partialFilterExpression: { status: 'completed', quick: true } });

module.exports = mongoose.model('Game', GameSchema);
