import * as reviewService from '../services/review.service.js';
import { sendSuccess } from '../utils/http.js';

export async function getReviewSummary(req, res) {
  const summary = await reviewService.getReviewSummary(req.validatedQuery || req.query);

  return sendSuccess(res, {
    message: 'Review summary retrieved successfully.',
    data: { summary },
  });
}

export async function listReviews(req, res) {
  const result = await reviewService.listReviews(req.validatedQuery || req.query);

  return sendSuccess(res, {
    message: 'Reviews retrieved successfully.',
    data: result,
  });
}

export async function getReviewById(req, res) {
  const review = await reviewService.getReviewById(req.params.id);

  return sendSuccess(res, {
    message: 'Review retrieved successfully.',
    data: { review },
  });
}

export async function createReview(req, res) {
  const review = await reviewService.createAdminReview(
    req.body,
    req.admin,
    req.files || []
  );

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Review created successfully.',
    data: { review },
  });
}

export async function updateReview(req, res) {
  const review = await reviewService.updateAdminReview(
    req.params.id,
    req.body,
    req.admin,
    req.files || []
  );

  return sendSuccess(res, {
    message: 'Review updated successfully.',
    data: { review },
  });
}

export async function moderateReview(req, res) {
  const review = await reviewService.moderateReview(req.params.id, req.body, req.admin);

  return sendSuccess(res, {
    message: 'Review moderation status updated successfully.',
    data: { review },
  });
}

export async function deleteReview(req, res) {
  const result = await reviewService.deleteReview(req.params.id, req.admin);

  return sendSuccess(res, {
    message: 'Review deleted successfully.',
    data: result,
  });
}
