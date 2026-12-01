import * as faqService from '../services/faq.service.js';
import { sendSuccess } from '../utils/http.js';

export async function getFaqSummary(_req, res) {
  const summary = await faqService.getFaqSummary();

  return sendSuccess(res, {
    message: 'FAQ summary retrieved successfully.',
    data: { summary },
  });
}

export async function listFaqs(req, res) {
  const result = await faqService.listFaqs(req.validatedQuery || req.query);

  return sendSuccess(res, {
    message: 'FAQs retrieved successfully.',
    data: result,
  });
}

export async function getFaqById(req, res) {
  const faq = await faqService.getFaqById(req.params.id);

  return sendSuccess(res, {
    message: 'FAQ retrieved successfully.',
    data: { faq },
  });
}

export async function createFaq(req, res) {
  const faq = await faqService.createFaq(req.body, req.admin);

  return sendSuccess(res, {
    statusCode: 201,
    message: 'FAQ created successfully.',
    data: { faq },
  });
}

export async function updateFaq(req, res) {
  const faq = await faqService.updateFaq(req.params.id, req.body, req.admin);

  return sendSuccess(res, {
    message: 'FAQ updated successfully.',
    data: { faq },
  });
}

export async function updateFaqStatus(req, res) {
  const faq = await faqService.updateFaqStatus(req.params.id, req.body, req.admin);

  return sendSuccess(res, {
    message:
      faq.status === 'published'
        ? 'FAQ published successfully.'
        : 'FAQ unpublished and moved to draft.',
    data: { faq },
  });
}

export async function reorderFaqs(req, res) {
  const result = await faqService.reorderFaqs(req.body.items, req.admin);

  return sendSuccess(res, {
    message: 'FAQs reordered successfully.',
    data: result,
  });
}

export async function deleteFaq(req, res) {
  const result = await faqService.deleteFaq(req.params.id, req.admin);

  return sendSuccess(res, {
    message: 'FAQ deleted successfully.',
    data: result,
  });
}
