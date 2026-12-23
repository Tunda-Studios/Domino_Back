const mongoose = require('mongoose');

const ReportSchema = new mongoose.Schema({
  reporterId: { type: String, required: true, index: true },
  gameId: { type: mongoose.Schema.Types.ObjectId, ref: 'Game', required: true, index: true },
  targetSeat: { type: Number },
  targetUserId: { type: String },
  reason: { type: String, required: true, maxlength: 200 },
  chatSnapshot: {
    type: [{ seat: Number, name: String, text: String }],
    default: []
  },
  status: { type: String, enum: ['open', 'reviewed', 'dismissed'], default: 'open' }
}, { timestamps: true });

ReportSchema.index({ reporterId: 1, gameId: 1, createdAt: -1 });

module.exports = mongoose.model('Report', ReportSchema);
