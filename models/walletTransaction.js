const mongoose = require('mongoose');

const WalletTransactionSchema = new mongoose.Schema({
  userId: { type: String, required: true, index: true },
  type: {
    type: String,
    required: true,
    enum: ['daily_claim', 'rewarded_ad', 'buy_effect', 'buy_theme', 'buy_placement', 'buy_word', 'buy_clothing', 'store_redeem', 'store_refund']
  },
  currency: { type: String, required: true, enum: ['Coins', 'Rubies'] },
  amount: { type: Number, required: true },
  balanceAfter: { type: Number },
  itemId: { type: String },
  itemName: { type: String },
  store: { type: String, enum: ['google', 'apple'] },
  receiptHash: { type: String, unique: true, sparse: true },
  status: { type: String, enum: ['completed', 'refunded', 'revoked'], default: 'completed' },
  meta: { type: mongoose.Schema.Types.Mixed }
}, { timestamps: true });

WalletTransactionSchema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.model('WalletTransaction', WalletTransactionSchema);
