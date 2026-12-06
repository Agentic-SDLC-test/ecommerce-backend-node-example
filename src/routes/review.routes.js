'use strict';

const express = require('express');
const {
  getReviews,
  getReviewEligibility,
  submitReview,
  getAdminReviews,
  setReviewVisibility,
  removeReview,
} = require('../controllers/review.controller');
const { checkAuth, isAdmin } = require('../middleware/auth.middleware');

const router = express.Router();

router.get('/reviews', getReviews);
router.get('/review-eligibility', checkAuth, getReviewEligibility);
router.post('/review', checkAuth, submitReview);
router.get('/admin/reviews', isAdmin, getAdminReviews);
router.get('/admin/review-visibility', isAdmin, setReviewVisibility);
router.get('/admin/delete-review', isAdmin, removeReview);

module.exports = router;
