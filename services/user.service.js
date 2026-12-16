import { Op, fn, col, literal } from 'sequelize';
import {
  sequelize,
  User,
  UserAddress,
  UserRefreshToken,
  UserOtp,
  Order,
  OrderItem,
  USER_STATUSES,
  ALL_USER_STATUSES,
  PAYMENT_STATUSES,
  ORDER_STATUSES,
} from '../models/index.js';
import { formatMinorUnits } from './coupon.service.js';
import {
  decimalToMinorUnits,
  buildDateRangeFilter,
} from './order.service.js';
import { UUID_REGEX, escapeLikeTerm } from '../utils/common.js';
import { AppError } from '../utils/http.js';

export const USER_SORT_FIELDS = Object.freeze({
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  lastLoginAt: 'last_login_at',
  fullName: 'full_name',
  email: 'email',
});

function logUserAudit(action, admin, targetUserId, details = {}) {
  if (process.env.NODE_ENV === 'test') return;
  console.info(
    JSON.stringify({
      type: 'admin_audit',
      domain: 'users',
      action,
      targetUserId,
      adminId: admin?.id ?? null,
      adminRole: admin?.role ?? null,
      ...details,
      timestamp: new Date().toISOString(),
    })
  );
}

export function assertValidUserId(userId) {
  const raw = typeof userId === 'string' ? userId.trim() : '';
  if (!UUID_REGEX.test(raw)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid customer ID format.', [
      { field: 'id', message: 'Customer ID must be a valid UUID.' },
    ]);
  }
  return raw;
}

export function normalizePhone(rawPhone) {
  if (rawPhone === undefined) return undefined;
  if (rawPhone === null) return null;
  if (typeof rawPhone !== 'string') {
    throw new AppError(400, 'VALIDATION_ERROR', 'phone must be a string or null.', [
      { field: 'phone', message: 'Invalid phone number type.' },
    ]);
  }

  const trimmed = rawPhone.trim();
  return trimmed === '' ? null : trimmed;
}

export function isValidPhone(phone) {
  if (phone === null || phone === undefined) return false;
  const trimmed = String(phone).trim();
  if (trimmed.length === 0 || trimmed.length > 20) return false;
  const digitsOnly = trimmed.replace(/[\s\-()]/g, '');
  return /^\+?[1-9]\d{9,14}$/.test(digitsOnly);
}

export function normalizeFullName(rawName) {
  if (rawName === undefined) return undefined;
  if (rawName === null) return null;
  if (typeof rawName !== 'string') {
    throw new AppError(400, 'VALIDATION_ERROR', 'fullName must be a string or null.', [
      { field: 'fullName', message: 'Invalid fullName type.' },
    ]);
  }

  const trimmed = rawName.trim();
  if (trimmed === '') return null;
  if (trimmed.length > 120) {
    throw new AppError(400, 'VALIDATION_ERROR', 'fullName must not exceed 120 characters.', [
      { field: 'fullName', message: 'fullName exceeds maximum length of 120 characters.' },
    ]);
  }
  return trimmed;
}

function emptyOrderStats() {
  return {
    orderCount: 0,
    paidOrderCount: 0,
    totalSpent: {
      INR: '0.00',
      USD: '0.00',
    },
    lastOrderAt: null,
  };
}

export function serializeCustomerAddress(address) {
  if (!address) return null;
  const createdAt = address.created_at ?? address.createdAt ?? null;
  const updatedAt = address.updated_at ?? address.updatedAt ?? null;

  return {
    id: address.id,
    label: address.label,
    fullName: address.fullName,
    phone: address.phone,
    addressLine1: address.addressLine1,
    addressLine2: address.addressLine2 ?? null,
    landmark: address.landmark ?? null,
    city: address.city,
    district: address.district ?? null,
    state: address.state,
    postalCode: address.postalCode,
    country: address.country,
    isDefault: Boolean(address.isDefault),
    createdAt: createdAt ? new Date(createdAt).toISOString() : null,
    updatedAt: updatedAt ? new Date(updatedAt).toISOString() : null,
  };
}

export function serializeCustomerListItem(user, orderStats = emptyOrderStats()) {
  if (!user) return null;
  const createdAt = user.created_at ?? user.createdAt ?? null;
  const updatedAt = user.updated_at ?? user.updatedAt ?? null;

  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName ?? null,
    phone: user.phone ?? null,
    isEmailVerified: Boolean(user.isEmailVerified),
    status: user.status,
    isBlocked: user.status === USER_STATUSES.SUSPENDED,
    lastLoginAt: user.lastLoginAt ? new Date(user.lastLoginAt).toISOString() : null,
    orderCount: orderStats.orderCount,
    paidOrderCount: orderStats.paidOrderCount,
    totalSpent: orderStats.totalSpent,
    lastOrderAt: orderStats.lastOrderAt,
    createdAt: createdAt ? new Date(createdAt).toISOString() : null,
    updatedAt: updatedAt ? new Date(updatedAt).toISOString() : null,
  };
}

export function serializeCustomerRecentOrder(order, itemSummary = { itemCount: 0, totalUnits: 0 }) {
  const createdAt = order.created_at ?? order.createdAt ?? null;

  return {
    id: order.id,
    orderNumber: order.orderNumber,
    status: order.status,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    currency: order.currency,
    grandTotalAmount: formatMinorUnits(decimalToMinorUnits(order.grandTotalAmount)),
    itemCount: itemSummary.itemCount,
    totalUnits: itemSummary.totalUnits,
    createdAt: createdAt ? new Date(createdAt).toISOString() : null,
  };
}

export function serializeCustomerDetail(
  user,
  {
    orderStats = emptyOrderStats(),
    addresses = [],
    activeSessionCount = 0,
    recentOrders = [],
  } = {}
) {
  const base = serializeCustomerListItem(user, orderStats);
  if (!base) return null;

  return {
    ...base,
    activeSessionCount: Number(activeSessionCount || 0),
    addressCount: addresses.length,
    addresses,
    recentOrders,
  };
}

async function fetchOrderStatsByUserIds(userIds) {
  const statsMap = new Map();
  if (!Array.isArray(userIds) || userIds.length === 0) {
    return statsMap;
  }

  const rows = await Order.findAll({
    where: { userId: { [Op.in]: userIds } },
    attributes: [
      'userId',
      [fn('COUNT', col('id')), 'orderCount'],
      [
        fn(
          'SUM',
          literal(
            `CASE WHEN payment_status = '${PAYMENT_STATUSES.PAID}' AND status != '${ORDER_STATUSES.CANCELLED}' THEN 1 ELSE 0 END`
          )
        ),
        'paidOrderCount',
      ],
      [
        fn(
          'SUM',
          literal(
            `CASE WHEN payment_status = '${PAYMENT_STATUSES.PAID}' AND status != '${ORDER_STATUSES.CANCELLED}' AND currency = 'INR' THEN grand_total_amount ELSE 0 END`
          )
        ),
        'spentInr',
      ],
      [
        fn(
          'SUM',
          literal(
            `CASE WHEN payment_status = '${PAYMENT_STATUSES.PAID}' AND status != '${ORDER_STATUSES.CANCELLED}' AND currency = 'USD' THEN grand_total_amount ELSE 0 END`
          )
        ),
        'spentUsd',
      ],
      [fn('MAX', col('created_at')), 'lastOrderAt'],
    ],
    group: ['user_id'],
    raw: true,
  });

  for (const row of rows) {
    const uid = row.userId ?? row.user_id;
    const inrMinor = decimalToMinorUnits(row.spentInr ?? 0);
    const usdMinor = decimalToMinorUnits(row.spentUsd ?? 0);

    statsMap.set(uid, {
      orderCount: Number(row.orderCount || 0),
      paidOrderCount: Number(row.paidOrderCount || 0),
      totalSpent: {
        INR: formatMinorUnits(inrMinor),
        USD: formatMinorUnits(usdMinor),
      },
      lastOrderAt: row.lastOrderAt ? new Date(row.lastOrderAt).toISOString() : null,
    });
  }

  return statsMap;
}

export async function getUserSummaryStats({ dateFrom, dateTo } = {}) {
  const where = {};
  const createdRange = buildDateRangeFilter(dateFrom, dateTo);
  if (createdRange) {
    where.created_at = createdRange;
  }

  const [statusRows, verifiedCount, usersWithOrders] = await Promise.all([
    User.findAll({
      where,
      attributes: ['status', [fn('COUNT', col('id')), 'count']],
      group: ['status'],
      raw: true,
    }),
    User.count({
      where: {
        ...where,
        isEmailVerified: true,
      },
    }),
    User.count({
      where: {
        ...where,
        [Op.and]: [
          literal('EXISTS (SELECT 1 FROM orders AS o WHERE o.user_id = `User`.`id`)'),
        ],
      },
    }),
  ]);

  const byStatus = {};
  for (const statusKey of ALL_USER_STATUSES) {
    byStatus[statusKey] = 0;
  }

  let totalUsers = 0;
  for (const row of statusRows) {
    const count = Number(row.count || 0);
    if (Object.prototype.hasOwnProperty.call(byStatus, row.status)) {
      byStatus[row.status] = count;
    }
    totalUsers += count;
  }

  return {
    totalUsers,
    activeUsers: byStatus[USER_STATUSES.ACTIVE],
    blockedUsers: byStatus[USER_STATUSES.SUSPENDED],
    verifiedUsers: Number(verifiedCount || 0),
    unverifiedUsers: Math.max(0, totalUsers - Number(verifiedCount || 0)),
    usersWithOrders: Number(usersWithOrders || 0),
    byStatus,
  };
}

export async function listUsers({
  page = 1,
  limit = 20,
  search = '',
  status,
  isEmailVerified,
  hasOrders,
  dateFrom,
  dateTo,
  sortBy = 'createdAt',
  sortOrder = 'desc',
} = {}) {
  const where = {};
  const andConditions = [];

  if (status) {
    where.status = status;
  }
  if (isEmailVerified !== undefined) {
    where.isEmailVerified = Boolean(isEmailVerified);
  }

  const createdRange = buildDateRangeFilter(dateFrom, dateTo);
  if (createdRange) {
    where.created_at = createdRange;
  }

  if (hasOrders === true) {
    andConditions.push(literal('EXISTS (SELECT 1 FROM orders AS o WHERE o.user_id = `User`.`id`)'));
  } else if (hasOrders === false) {
    andConditions.push(
      literal('NOT EXISTS (SELECT 1 FROM orders AS o WHERE o.user_id = `User`.`id`)')
    );
  }

  const trimmedSearch = typeof search === 'string' ? search.trim() : '';
  if (trimmedSearch) {
    const likePattern = `%${escapeLikeTerm(trimmedSearch)}%`;
    andConditions.push({
      [Op.or]: [
        { email: { [Op.like]: likePattern } },
        { fullName: { [Op.like]: likePattern } },
        { phone: { [Op.like]: likePattern } },
      ],
    });
  }

  if (andConditions.length > 0) {
    where[Op.and] = andConditions;
  }

  const sortCol = USER_SORT_FIELDS[sortBy] || USER_SORT_FIELDS.createdAt;
  const sortDir = String(sortOrder).toUpperCase() === 'ASC' ? 'ASC' : 'DESC';
  const offset = (page - 1) * limit;

  const { count: totalItems, rows } = await User.findAndCountAll({
    where,
    order: [
      [sortCol, sortDir],
      ['id', 'ASC'],
    ],
    limit,
    offset,
  });

  const userIds = rows.map((row) => row.id);
  const statsMap = await fetchOrderStatsByUserIds(userIds);
  const users = rows.map((row) =>
    serializeCustomerListItem(row, statsMap.get(row.id) || emptyOrderStats())
  );

  return {
    users,
    pagination: {
      page,
      limit,
      totalItems,
      totalPages: totalItems === 0 ? 0 : Math.ceil(totalItems / limit),
    },
  };
}

export async function getAdminUserById(userId) {
  const normalizedId = assertValidUserId(userId);
  const user = await User.findByPk(normalizedId);

  if (!user) {
    throw new AppError(404, 'USER_NOT_FOUND', 'Customer account not found.');
  }

  const [statsMap, addressRows, activeSessionCount, recentOrderRows] = await Promise.all([
    fetchOrderStatsByUserIds([normalizedId]),
    UserAddress.findAll({
      where: { userId: normalizedId },
      order: [
        ['isDefault', 'DESC'],
        ['created_at', 'DESC'],
      ],
    }),
    UserRefreshToken.count({
      where: {
        userId: normalizedId,
        revokedAt: null,
        expiresAt: { [Op.gt]: new Date() },
      },
    }),
    Order.findAll({
      where: { userId: normalizedId },
      order: [
        ['created_at', 'DESC'],
        ['id', 'ASC'],
      ],
      limit: 10,
    }),
  ]);

  const orderIds = recentOrderRows.map((o) => o.id);
  const itemSummaryMap = new Map();

  if (orderIds.length > 0) {
    const itemRows = await OrderItem.findAll({
      where: { orderId: { [Op.in]: orderIds } },
      attributes: [
        'orderId',
        [fn('COUNT', col('id')), 'itemCount'],
        [fn('SUM', col('quantity')), 'totalUnits'],
      ],
      group: ['order_id'],
      raw: true,
    });

    for (const row of itemRows) {
      const oid = row.orderId ?? row.order_id;
      itemSummaryMap.set(oid, {
        itemCount: Number(row.itemCount || 0),
        totalUnits: Number(row.totalUnits || 0),
      });
    }
  }

  return serializeCustomerDetail(user, {
    orderStats: statsMap.get(normalizedId) || emptyOrderStats(),
    addresses: addressRows.map(serializeCustomerAddress),
    activeSessionCount,
    recentOrders: recentOrderRows.map((order) =>
      serializeCustomerRecentOrder(order, itemSummaryMap.get(order.id) || { itemCount: 0, totalUnits: 0 })
    ),
  });
}

export async function updateAdminUserProfile(userId, payload = {}, admin = null) {
  const normalizedId = assertValidUserId(userId);
  const fullName = normalizeFullName(payload.fullName);
  const phone = normalizePhone(payload.phone);

  if (fullName === undefined && phone === undefined) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'At least one editable field (fullName or phone) is required.',
      [{ field: 'body', message: 'Provide fullName or phone to update.' }]
    );
  }

  if (phone !== undefined && phone !== null && !isValidPhone(phone)) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Please enter a valid phone number (10 to 15 digits, optional + prefix).',
      [{ field: 'phone', message: 'Invalid phone number format.' }]
    );
  }

  const changedFields = [];

  await sequelize.transaction(async (transaction) => {
    const user = await User.findByPk(normalizedId, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (!user) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Customer account not found.');
    }

    if (fullName !== undefined && fullName !== user.fullName) {
      user.fullName = fullName;
      changedFields.push('fullName');
    }

    if (phone !== undefined && phone !== user.phone) {
      user.phone = phone;
      changedFields.push('phone');
    }

    if (changedFields.length > 0) {
      await user.save({ transaction });
    }
  });

  logUserAudit('USER_PROFILE_UPDATED', admin, normalizedId, {
    changedFields,
  });

  return getAdminUserById(normalizedId);
}

export async function blockUser(userId, payload = {}, admin = null) {
  const normalizedId = assertValidUserId(userId);
  const reason = typeof payload.reason === 'string' ? payload.reason.trim() : '';

  if (reason.length < 3 || reason.length > 255) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Block reason must be between 3 and 255 characters.',
      [{ field: 'reason', message: 'Provide a valid reason between 3 and 255 characters.' }]
    );
  }

  let revokedSessionsCount = 0;
  let invalidatedOtpsCount = 0;
  let userEmail = null;

  await sequelize.transaction(async (transaction) => {
    const user = await User.findByPk(normalizedId, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (!user) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Customer account not found.');
    }

    if (user.status === USER_STATUSES.SUSPENDED) {
      throw new AppError(409, 'USER_ALREADY_BLOCKED', 'Customer account is already blocked.');
    }

    userEmail = user.email;
    const now = new Date();

    user.status = USER_STATUSES.SUSPENDED;
    await user.save({ transaction });

    const [sessionUpdateCount] = await UserRefreshToken.update(
      { revokedAt: now },
      {
        where: {
          userId: user.id,
          revokedAt: null,
        },
        transaction,
      }
    );
    revokedSessionsCount = Number(sessionUpdateCount || 0);

    const [otpUpdateCount] = await UserOtp.update(
      { consumedAt: now },
      {
        where: {
          email: user.email,
          consumedAt: null,
        },
        transaction,
      }
    );
    invalidatedOtpsCount = Number(otpUpdateCount || 0);
  });

  logUserAudit('USER_BLOCKED', admin, normalizedId, {
    email: userEmail,
    reason,
    revokedSessionsCount,
    invalidatedOtpsCount,
  });

  const user = await getAdminUserById(normalizedId);
  return {
    user,
    revokedSessionsCount,
    invalidatedOtpsCount,
  };
}

export async function unblockUser(userId, payload = {}, admin = null) {
  const normalizedId = assertValidUserId(userId);
  const rawReason = payload?.reason;
  const reason =
    typeof rawReason === 'string' && rawReason.trim() !== '' ? rawReason.trim() : null;

  if (reason && reason.length > 255) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Unblock reason must not exceed 255 characters.', [
      { field: 'reason', message: 'Unblock reason exceeds 255 characters.' },
    ]);
  }

  let userEmail = null;

  await sequelize.transaction(async (transaction) => {
    const user = await User.findByPk(normalizedId, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (!user) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Customer account not found.');
    }

    if (user.status === USER_STATUSES.ACTIVE) {
      throw new AppError(409, 'USER_ALREADY_ACTIVE', 'Customer account is already active.');
    }

    userEmail = user.email;
    user.status = USER_STATUSES.ACTIVE;
    await user.save({ transaction });
  });

  logUserAudit('USER_UNBLOCKED', admin, normalizedId, {
    email: userEmail,
    reason,
  });

  const user = await getAdminUserById(normalizedId);
  return { user };
}
