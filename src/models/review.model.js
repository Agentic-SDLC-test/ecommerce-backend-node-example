'use strict';

const mongoose = require('mongoose');

const reviewSchema = new mongoose.Schema(
  {
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'product', required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'user', required: true },
    rating: {
      type: Number,
      required: true,
      min: 1,
      max: 5,
      validate: { validator: Number.isInteger, message: 'Rating must be an integer between 1 and 5' },
    },
    comment: { type: String, maxlength: 500, default: '' },
    verifiedPurchase: { type: Boolean, default: true },
    hidden: { type: Boolean, default: false },
  },
  { timestamps: true }
);

// One review per (user, product).
reviewSchema.index({ user: 1, productId: 1 }, { unique: true });
reviewSchema.index({ productId: 1, hidden: 1, createdAt: -1 });

module.exports = mongoose.model('review', reviewSchema);
