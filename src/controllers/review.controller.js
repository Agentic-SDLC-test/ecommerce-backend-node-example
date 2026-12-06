'use strict';

const mongoose = require('mongoose');
const Review = require('../models/review.model');
const Order = require('../models/order.model');
const Product = require('../models/product.model');
const asyncHandler = require('../utils/asyncHandler');
const logger = require('../utils/logger');

const COMMENT_MAX_LENGTH = 500;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const NOT_PURCHASER_REASON = 'Only customers who purchased this product can review it';

const isValidId = (id) => mongoose.Types.ObjectId.isValid(id);

const log = (event, fields) => logger.info(JSON.stringify({ event, ...fields }));

const hasPurchased = (userId, productId) =>
  Order.exists({ user: userId, 'items.productId': productId });

// Public shape: reviewer name only, never email.
const publicReview = (r) => ({
  _id: r._id,
  productId: r.productId,
  user: { _id: r.user?._id ?? r.user, name: r.user?.name ?? 'Customer' },
  rating: r.rating,
  comment: r.comment,
  verifiedPurchase: r.verifiedPurchase,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});

async function computeSummary(productId) {
  const rows = await Review.aggregate([
    { $match: { productId: new mongoose.Types.ObjectId(productId), hidden: false } },
    { $group: { _id: '$rating', count: { $sum: 1 } } },
  ]);
  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let count = 0;
  let total = 0;
  rows.forEach((row) => {
    distribution[row._id] = row.count;
    count += row.count;
    total += row._id * row.count;
  });
  const average = count ? Math.round((total / count) * 10) / 10 : 0;
  return { average, count, distribution };
}

/**
 * GET /reviews?productId=&limit=   (public)
 */
const getReviews = asyncHandler(async (req, res) => {
  const { productId } = req.query;
  if (!productId || !isValidId(productId)) {
    return res.status(400).json({ success: false, message: 'productId is required' });
  }
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const [summary, reviews] = await Promise.all([
    computeSummary(productId),
    Review.find({ productId, hidden: false })
      .sort({ createdAt: -1 })
      .limit(limit)
      .populate({ path: 'user', select: 'name' }),
  ]);
  return res.json({ success: true, data: { summary, reviews: reviews.map(publicReview) } });
});

/**
 * GET /review-eligibility?productId=   (auth)
 */
const getReviewEligibility = asyncHandler(async (req, res) => {
  const { productId } = req.query;
  if (!productId || !isValidId(productId)) {
    return res.status(400).json({ success: false, message: 'productId is required' });
  }
  const canReview = !!(await hasPurchased(req.user._id, productId));
  const mine = await Review.findOne({ user: req.user._id, productId }).populate({
    path: 'user',
    select: 'name',
  });
  return res.json({
    success: true,
    data: {
      canReview,
      reason: canReview ? null : NOT_PURCHASER_REASON,
      myReview: mine ? { ...publicReview(mine), hidden: mine.hidden } : null,
    },
  });
});

/**
 * POST /review   (auth) — create or edit the caller's review of a product.
 */
const submitReview = asyncHandler(async (req, res) => {
  const { productId, rating } = req.body;
  const userId = req.user._id;

  if (!productId || !isValidId(productId) || !(await Product.exists({ _id: productId }))) {
    return res.status(400).json({ success: false, message: 'Product not found' });
  }
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    log('review.rejected', { productId, userId, reason: 'invalid_rating' });
    return res
      .status(400)
      .json({ success: false, message: 'Rating must be an integer between 1 and 5' });
  }
  const rawComment = req.body.comment === undefined || req.body.comment === null ? '' : req.body.comment;
  if (typeof rawComment !== 'string' || rawComment.trim().length > COMMENT_MAX_LENGTH) {
    log('review.rejected', { productId, userId, reason: 'invalid_comment' });
    return res
      .status(400)
      .json({ success: false, message: 'Comment must be 500 characters or fewer' });
  }
  if (!(await hasPurchased(userId, productId))) {
    log('review.rejected', { productId, userId, reason: 'not_purchaser' });
    return res
      .status(403)
      .json({ success: false, message: 'You can only review products you have purchased' });
  }

  const comment = rawComment.trim();
  const existing = await Review.findOne({ user: userId, productId });
  let review;
  if (existing) {
    existing.rating = rating;
    existing.comment = comment;
    review = await existing.save();
  } else {
    review = await Review.create({ productId, user: userId, rating, comment });
  }
  await review.populate({ path: 'user', select: 'name' });
  log('review.submitted', { reviewId: review._id, productId, userId, rating, created: !existing });
  return res
    .status(existing ? 200 : 201)
    .json({ success: true, message: existing ? 'Review updated' : 'Review submitted', data: publicReview(review) });
});

/**
 * GET /admin/reviews   (admin) — every review, hidden included.
 */
const getAdminReviews = asyncHandler(async (req, res) => {
  const reviews = await Review.find()
    .sort({ createdAt: -1 })
    .populate({ path: 'user', select: 'name email' })
    .populate({ path: 'productId', select: 'title' });
  const data = reviews.map((r) => ({
    ...publicReview({ ...r.toObject(), productId: r.productId?._id, user: r.user }),
    user: { _id: r.user?._id, name: r.user?.name, email: r.user?.email },
    hidden: r.hidden,
    productTitle: r.productId?.title ?? 'Unknown Product',
  }));
  return res.json({ success: true, data });
});

/**
 * GET /admin/review-visibility?id=&hidden=true|false   (admin)
 */
const setReviewVisibility = asyncHandler(async (req, res) => {
  const { id, hidden } = req.query;
  if (hidden !== 'true' && hidden !== 'false') {
    return res.status(400).json({ success: false, message: 'hidden must be true or false' });
  }
  const review = isValidId(id) ? await Review.findById(id) : null;
  if (!review) {
    return res.status(404).json({ success: false, message: 'Review not found' });
  }
  review.hidden = hidden === 'true';
  await review.save();
  await review.populate({ path: 'user', select: 'name' });
  log('review.visibility_changed', { reviewId: review._id, adminId: req.user._id, hidden: review.hidden });
  return res.json({
    success: true,
    message: review.hidden ? 'Review hidden' : 'Review visible',
    data: { ...publicReview(review), hidden: review.hidden },
  });
});

/**
 * GET /admin/delete-review?id=   (admin) — permanent removal.
 */
const removeReview = asyncHandler(async (req, res) => {
  const { id } = req.query;
  const review = isValidId(id) ? await Review.findByIdAndDelete(id) : null;
  if (!review) {
    return res.status(404).json({ success: false, message: 'Review not found' });
  }
  log('review.removed', { reviewId: review._id, adminId: req.user._id });
  return res.json({ success: true, message: 'Review removed' });
});

module.exports = {
  getReviews,
  getReviewEligibility,
  submitReview,
  getAdminReviews,
  setReviewVisibility,
  removeReview,
};
