import * as legalPageService from '../services/legalPage.service.js';
import { sendSuccess } from '../utils/http.js';

export async function getLegalPageSummary(_req, res) {
  const summary = await legalPageService.getLegalPageSummary();

  return sendSuccess(res, {
    message: 'Legal pages summary retrieved successfully.',
    data: { summary },
  });
}

export async function listLegalPages(req, res) {
  const result = await legalPageService.listLegalPages(req.validatedQuery || req.query);

  return sendSuccess(res, {
    message: 'Legal pages retrieved successfully.',
    data: result,
  });
}

export async function getLegalPageById(req, res) {
  const legalPage = await legalPageService.getLegalPageById(req.params.id);

  return sendSuccess(res, {
    message: 'Legal page retrieved successfully.',
    data: { legalPage },
  });
}

export async function createLegalPage(req, res) {
  const legalPage = await legalPageService.createLegalPage(req.body, req.admin);

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Legal page created successfully.',
    data: { legalPage },
  });
}

export async function updateLegalPage(req, res) {
  const legalPage = await legalPageService.updateLegalPage(req.params.id, req.body, req.admin);

  return sendSuccess(res, {
    message: 'Legal page updated successfully.',
    data: { legalPage },
  });
}

export async function updateLegalPageStatus(req, res) {
  const legalPage = await legalPageService.updateLegalPageStatus(
    req.params.id,
    req.body,
    req.admin
  );

  return sendSuccess(res, {
    message:
      legalPage.status === 'published'
        ? 'Legal page published successfully.'
        : 'Legal page unpublished and moved to draft.',
    data: { legalPage },
  });
}

export async function reorderLegalPages(req, res) {
  const result = await legalPageService.reorderLegalPages(req.body.items, req.admin);

  return sendSuccess(res, {
    message: 'Legal pages reordered successfully.',
    data: result,
  });
}

export async function deleteLegalPage(req, res) {
  const result = await legalPageService.deleteLegalPage(req.params.id, req.admin);

  return sendSuccess(res, {
    message: 'Legal page deleted successfully.',
    data: result,
  });
}
