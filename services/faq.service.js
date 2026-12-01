import crypto from 'node:crypto';
import { Op, fn, col } from 'sequelize';
import {
  sequelize,
  Faq,
  FAQ_STATUSES,
  ALL_FAQ_STATUSES,
  ADMIN_ROLES,
} from '../models/index.js';
import { UUID_REGEX, escapeLikeTerm } from './order.service.js';
import {
  sanitizeRichTextHtml,
  extractPlainTextFromHtml,
  buildExcerpt,
  sanitizeAdminAttribution,
  ADMIN_ATTRIBUTION_INCLUDE,
} from './legalPage.service.js';
import { AppError } from '../utils/http.js';

export const MAX_FAQ_ANSWER_LENGTH = 50000;
export const MIN_PUBLISHED_FAQ_ANSWER_LENGTH = 10;
export const MAX_FAQ_CATEGORY_LENGTH = 100;

export const FAQ_SORT_FIELDS = Object.freeze({
  sortOrder: 'sort_order',
  category: 'category',
  question: 'question',
  status: 'status',
  publishedAt: 'published_at',
  createdAt: 'created_at',
  updatedAt: 'updated_at',
});

function logFaqAudit(action, admin, faqId, details = {}) {
  if (process.env.NODE_ENV === 'test') return;
  console.info(
    JSON.stringify({
      type: 'admin_audit',
      domain: 'faqs',
      action,
      faqId,
      adminId: admin?.id ?? null,
      adminRole: admin?.role ?? null,
      ...details,
      timestamp: new Date().toISOString(),
    })
  );
}

export function assertValidFaqId(id) {
  const raw = typeof id === 'string' ? id.trim() : '';
  if (!UUID_REGEX.test(raw)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid FAQ ID format.', [
      { field: 'id', message: 'FAQ ID must be a valid UUID.' },
    ]);
  }
  return raw;
}

export function normalizeFaqCategory(rawCategory) {
  if (rawCategory === undefined) return undefined;
  if (rawCategory === null) return null;
  if (typeof rawCategory !== 'string') {
    throw new AppError(400, 'VALIDATION_ERROR', 'category must be a string or null.', [
      { field: 'category', message: 'Invalid FAQ category type.' },
    ]);
  }

  const trimmed = rawCategory.trim();
  if (!trimmed) return null;

  if (trimmed.length > MAX_FAQ_CATEGORY_LENGTH) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `FAQ category must not exceed ${MAX_FAQ_CATEGORY_LENGTH} characters.`,
      [{ field: 'category', message: `category exceeds ${MAX_FAQ_CATEGORY_LENGTH} characters.` }]
    );
  }

  return trimmed;
}

export function canPublishFaqs(admin) {
  if (!admin) return false;
  if (admin.role === ADMIN_ROLES.SUPER_ADMIN) return true;
  return Array.isArray(admin.permissions) && admin.permissions.includes('faqs:publish');
}

export function assertFaqPublishReady({ question, answer }) {
  const trimmedQuestion = typeof question === 'string' ? question.trim() : '';
  const plainAnswer = extractPlainTextFromHtml(answer);

  if (!trimmedQuestion || plainAnswer.length < MIN_PUBLISHED_FAQ_ANSWER_LENGTH) {
    throw new AppError(
      400,
      'PUBLISH_VALIDATION_FAILED',
      `Cannot publish FAQ without a question and at least ${MIN_PUBLISHED_FAQ_ANSWER_LENGTH} characters of readable answer text.`,
      [
        {
          field: 'answer',
          message: `Published answer must contain at least ${MIN_PUBLISHED_FAQ_ANSWER_LENGTH} characters of readable text.`,
        },
      ]
    );
  }
}

export function sanitizeFaqListItem(faqInstance) {
  if (!faqInstance) return null;
  const plain =
    typeof faqInstance.get === 'function' ? faqInstance.get({ plain: true }) : faqInstance;

  const createdAt = plain.created_at ?? plain.createdAt ?? null;
  const updatedAt = plain.updated_at ?? plain.updatedAt ?? null;
  const plainText = extractPlainTextFromHtml(plain.answer ?? '');

  return {
    id: plain.id,
    category: plain.category ?? null,
    question: plain.question,
    excerpt: buildExcerpt(plainText),
    characterCount: plainText.length,
    status: plain.status,
    isPublished: plain.status === FAQ_STATUSES.PUBLISHED,
    sortOrder: Number(plain.sortOrder ?? plain.sort_order ?? 0),
    publishedAt: plain.publishedAt ? new Date(plain.publishedAt).toISOString() : null,
    createdByAdmin: sanitizeAdminAttribution(plain.createdByAdmin),
    updatedByAdmin: sanitizeAdminAttribution(plain.updatedByAdmin),
    createdAt: createdAt ? new Date(createdAt).toISOString() : null,
    updatedAt: updatedAt ? new Date(updatedAt).toISOString() : null,
  };
}

export function sanitizeFaqDetail(faqInstance) {
  const base = sanitizeFaqListItem(faqInstance);
  if (!base) return null;
  const plain =
    typeof faqInstance.get === 'function' ? faqInstance.get({ plain: true }) : faqInstance;

  return {
    ...base,
    answer: plain.answer ?? '',
  };
}

export async function getFaqSummary() {
  const [statusRows, uncategorizedFaqs, categoryRows] = await Promise.all([
    Faq.findAll({
      attributes: ['status', [fn('COUNT', col('id')), 'count']],
      group: ['status'],
      raw: true,
    }),
    Faq.count({
      where: { category: null },
    }),
    Faq.findAll({
      where: { category: { [Op.ne]: null } },
      attributes: [[fn('DISTINCT', col('category')), 'category']],
      order: [['category', 'ASC']],
      raw: true,
    }),
  ]);

  const byStatus = {};
  for (const statusKey of ALL_FAQ_STATUSES) {
    byStatus[statusKey] = 0;
  }

  let totalFaqs = 0;
  for (const row of statusRows) {
    const count = Number(row.count || 0);
    if (Object.prototype.hasOwnProperty.call(byStatus, row.status)) {
      byStatus[row.status] = count;
    }
    totalFaqs += count;
  }

  const categories = categoryRows
    .map((row) => (typeof row.category === 'string' ? row.category.trim() : ''))
    .filter(Boolean);

  return {
    totalFaqs,
    publishedFaqs: byStatus[FAQ_STATUSES.PUBLISHED],
    draftFaqs: byStatus[FAQ_STATUSES.DRAFT],
    uncategorizedFaqs: Number(uncategorizedFaqs || 0),
    byStatus,
    categories,
  };
}

export async function listFaqs({
  page = 1,
  limit = 20,
  search = '',
  status,
  category,
  uncategorized,
  sortBy = 'sortOrder',
  sortOrder = 'asc',
} = {}) {
  const where = {};

  if (status) {
    where.status = status;
  }

  if (uncategorized === true) {
    where.category = null;
  } else if (category !== undefined) {
    const normalizedCat = normalizeFaqCategory(category);
    if (normalizedCat) {
      where.category = normalizedCat;
    }
  }

  const trimmedSearch = typeof search === 'string' ? search.trim() : '';
  if (trimmedSearch) {
    const pattern = `%${escapeLikeTerm(trimmedSearch)}%`;
    where[Op.or] = [
      { question: { [Op.like]: pattern } },
      { answer: { [Op.like]: pattern } },
      { category: { [Op.like]: pattern } },
    ];
  }

  const sortCol = FAQ_SORT_FIELDS[sortBy] || FAQ_SORT_FIELDS.sortOrder;
  const sortDir = String(sortOrder).toUpperCase() === 'DESC' ? 'DESC' : 'ASC';
  const offset = (page - 1) * limit;

  const { rows, count: totalItems } = await Faq.findAndCountAll({
    where,
    include: ADMIN_ATTRIBUTION_INCLUDE,
    distinct: true,
    order: [
      [sortCol, sortDir],
      ['created_at', 'DESC'],
      ['id', 'ASC'],
    ],
    limit,
    offset,
  });

  return {
    faqs: rows.map(sanitizeFaqListItem),
    pagination: {
      page,
      limit,
      totalItems,
      totalPages: totalItems === 0 ? 0 : Math.ceil(totalItems / limit),
    },
  };
}

export async function getFaqById(id) {
  const normalizedId = assertValidFaqId(id);
  const faq = await Faq.findByPk(normalizedId, {
    include: ADMIN_ATTRIBUTION_INCLUDE,
  });

  if (!faq) {
    throw new AppError(404, 'FAQ_NOT_FOUND', 'FAQ not found.');
  }

  return sanitizeFaqDetail(faq);
}

export async function createFaq(payload = {}, admin = null) {
  const question = typeof payload.question === 'string' ? payload.question.trim() : '';
  if (!question || question.length > 300) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Question is required (max 300 chars).', [
      { field: 'question', message: 'Question must be between 1 and 300 characters.' },
    ]);
  }

  const category = normalizeFaqCategory(payload.category) ?? null;
  const answer = sanitizeRichTextHtml(payload.answer ?? '', {
    maxLength: MAX_FAQ_ANSWER_LENGTH,
    field: 'answer',
    label: 'FAQ answer',
  });
  const targetStatus = payload.status || FAQ_STATUSES.DRAFT;

  if (targetStatus === FAQ_STATUSES.PUBLISHED) {
    if (!canPublishFaqs(admin)) {
      throw new AppError(
        403,
        'FORBIDDEN',
        'Publishing an FAQ requires the faqs:publish permission.'
      );
    }
    assertFaqPublishReady({ question, answer });
  }

  const faqId = crypto.randomUUID();
  const now = new Date();

  await sequelize.transaction(async (transaction) => {
    await Faq.create(
      {
        id: faqId,
        category,
        question,
        answer,
        status: targetStatus,
        sortOrder: payload.sortOrder ?? 0,
        publishedAt: targetStatus === FAQ_STATUSES.PUBLISHED ? now : null,
        createdByAdminId: admin?.id ?? null,
        updatedByAdminId: admin?.id ?? null,
      },
      { transaction }
    );
  });

  logFaqAudit('FAQ_CREATED', admin, faqId, {
    status: targetStatus,
    category,
  });

  return getFaqById(faqId);
}

export async function updateFaq(id, payload = {}, admin = null) {
  const normalizedId = assertValidFaqId(id);
  let statusChanged = false;
  let finalStatus = null;
  let finalCategory = null;

  await sequelize.transaction(async (transaction) => {
    const faq = await Faq.findByPk(normalizedId, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (!faq) {
      throw new AppError(404, 'FAQ_NOT_FOUND', 'FAQ not found.');
    }

    const nextQuestion =
      payload.question !== undefined ? String(payload.question).trim() : faq.question;
    if (!nextQuestion || nextQuestion.length > 300) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Question cannot be empty (max 300 chars).', [
        { field: 'question', message: 'Question must be between 1 and 300 characters.' },
      ]);
    }

    const nextCategory =
      payload.category !== undefined ? normalizeFaqCategory(payload.category) : faq.category;
    const nextAnswer =
      payload.answer !== undefined
        ? sanitizeRichTextHtml(payload.answer, {
            maxLength: MAX_FAQ_ANSWER_LENGTH,
            field: 'answer',
            label: 'FAQ answer',
          })
        : faq.answer;
    const nextStatus = payload.status !== undefined ? payload.status : faq.status;

    if (nextStatus !== faq.status) {
      if (!canPublishFaqs(admin)) {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Changing FAQ publish status requires the faqs:publish permission.'
        );
      }
      statusChanged = true;
    }

    if (nextStatus === FAQ_STATUSES.PUBLISHED) {
      assertFaqPublishReady({ question: nextQuestion, answer: nextAnswer });
    }

    const updates = {
      question: nextQuestion,
      category: nextCategory,
      answer: nextAnswer,
      status: nextStatus,
      updatedByAdminId: admin?.id ?? null,
    };

    if (payload.sortOrder !== undefined) {
      updates.sortOrder = payload.sortOrder;
    }

    if (nextStatus === FAQ_STATUSES.PUBLISHED && (statusChanged || !faq.publishedAt)) {
      updates.publishedAt = new Date();
    }

    await faq.update(updates, { transaction });

    finalStatus = nextStatus;
    finalCategory = nextCategory;
  });

  logFaqAudit('FAQ_UPDATED', admin, normalizedId, {
    status: finalStatus,
    statusChanged,
    category: finalCategory,
  });

  return getFaqById(normalizedId);
}

export async function updateFaqStatus(id, { status }, admin = null) {
  const normalizedId = assertValidFaqId(id);

  if (!ALL_FAQ_STATUSES.includes(status)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Status must be draft or published.', [
      { field: 'status', message: 'Invalid FAQ status.' },
    ]);
  }

  await sequelize.transaction(async (transaction) => {
    const faq = await Faq.findByPk(normalizedId, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (!faq) {
      throw new AppError(404, 'FAQ_NOT_FOUND', 'FAQ not found.');
    }

    if (status === FAQ_STATUSES.PUBLISHED) {
      assertFaqPublishReady({ question: faq.question, answer: faq.answer });
    }

    const updates = {
      status,
      updatedByAdminId: admin?.id ?? null,
    };

    if (status === FAQ_STATUSES.PUBLISHED) {
      updates.publishedAt = new Date();
    }

    await faq.update(updates, { transaction });
  });

  logFaqAudit(
    status === FAQ_STATUSES.PUBLISHED ? 'FAQ_PUBLISHED' : 'FAQ_UNPUBLISHED',
    admin,
    normalizedId,
    { status }
  );

  return getFaqById(normalizedId);
}

export async function reorderFaqs(items = [], admin = null) {
  const ids = items.map((item) => item.id);
  const uniqueIds = new Set(ids);

  if (uniqueIds.size !== ids.length) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Duplicate FAQ IDs are not allowed in reorder payload.',
      [{ field: 'items', message: 'Duplicate FAQ IDs detected.' }]
    );
  }

  const existing = await Faq.findAll({
    where: { id: { [Op.in]: ids } },
    attributes: ['id'],
  });

  if (existing.length !== ids.length) {
    throw new AppError(404, 'FAQ_NOT_FOUND', 'One or more FAQ IDs were not found.');
  }

  await sequelize.transaction(async (transaction) => {
    for (const item of items) {
      await Faq.update(
        {
          sortOrder: item.sortOrder,
          updatedByAdminId: admin?.id ?? null,
        },
        { where: { id: item.id }, transaction }
      );
    }
  });

  logFaqAudit('FAQS_REORDERED', admin, null, {
    reorderedCount: items.length,
  });

  const updated = await Faq.findAll({
    where: { id: { [Op.in]: ids } },
    include: ADMIN_ATTRIBUTION_INCLUDE,
    order: [
      ['sort_order', 'ASC'],
      ['created_at', 'DESC'],
    ],
  });

  return {
    faqs: updated.map(sanitizeFaqListItem),
  };
}

export async function deleteFaq(id, admin = null) {
  const normalizedId = assertValidFaqId(id);

  await sequelize.transaction(async (transaction) => {
    const faq = await Faq.findByPk(normalizedId, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (!faq) {
      throw new AppError(404, 'FAQ_NOT_FOUND', 'FAQ not found.');
    }

    await faq.update(
      {
        status: FAQ_STATUSES.DRAFT,
        updatedByAdminId: admin?.id ?? null,
      },
      { transaction }
    );
    await faq.destroy({ transaction });
  });

  logFaqAudit('FAQ_DELETED', admin, normalizedId);

  return { id: normalizedId, deleted: true };
}
