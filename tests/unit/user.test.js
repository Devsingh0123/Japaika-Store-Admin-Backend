import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PERMISSION_CATALOG, PERMISSION_SET } from '../../config/permissions.js';
import { normalizePermissionList } from '../../services/admin.service.js';
import {
  User,
  UserAddress,
  UserRefreshToken,
  UserOtp,
  USER_STATUSES,
  ALL_USER_STATUSES,
  ADDRESS_LABELS,
} from '../../models/index.js';
import {
  assertValidUserId,
  normalizePhone,
  isValidPhone,
  normalizeFullName,
  serializeCustomerAddress,
  serializeCustomerListItem,
  serializeCustomerRecentOrder,
  serializeCustomerDetail,
} from '../../services/user.service.js';

describe('Customer (user) models, permissions, validation & serializers unit tests', () => {
  it('registers users permissions with advisory requires metadata and zero auto-grants', () => {
    for (const key of ['users:read', 'users:update', 'users:block']) {
      assert.equal(PERMISSION_SET.has(key), true, `Expected ${key} in PERMISSION_SET`);
    }

    const readEntry = PERMISSION_CATALOG.find((item) => item.key === 'users:read');
    const updateEntry = PERMISSION_CATALOG.find((item) => item.key === 'users:update');
    const blockEntry = PERMISSION_CATALOG.find((item) => item.key === 'users:block');

    assert.equal(readEntry.module, 'users');
    assert.equal(readEntry.moduleLabel, 'Users');
    assert.equal(readEntry.label, 'View Users');
    assert.equal(
      readEntry.description,
      'View user accounts, summary metrics, saved addresses, order history, and active session counts.'
    );
    assert.deepEqual(readEntry.requires, []);

    assert.equal(updateEntry.moduleLabel, 'Users');
    assert.equal(updateEntry.label, 'Edit Users');
    assert.equal(
      updateEntry.description,
      'Update editable user contact details such as full name and phone number.'
    );
    assert.deepEqual(updateEntry.requires, ['users:read']);

    assert.equal(blockEntry.moduleLabel, 'Users');
    assert.equal(blockEntry.label, 'Block & Unblock Users');
    assert.equal(
      blockEntry.description,
      'Suspend or reactivate user accounts and immediately revoke active sessions and pending OTPs.'
    );
    assert.deepEqual(blockEntry.requires, ['users:read']);

    // Assigning users:block without users:read must NOT auto-grant users:read
    const normalized = normalizePermissionList(['users:block']);
    assert.deepEqual(normalized, ['users:block']);
    assert.equal(normalized.includes('users:read'), false);
  });

  it('defines aligned User, UserAddress, UserRefreshToken, and UserOtp Sequelize schemas', () => {
    assert.deepEqual(ALL_USER_STATUSES, [USER_STATUSES.ACTIVE, USER_STATUSES.SUSPENDED]);
    assert.deepEqual(ADDRESS_LABELS, ['home', 'work', 'other']);

    assert.equal(User.tableName, 'users');
    assert.equal(User.options.paranoid, true);
    assert.equal(Object.prototype.hasOwnProperty.call(User.rawAttributes, 'blockedReason'), false);

    assert.equal(UserAddress.tableName, 'user_addresses');
    assert.equal(UserAddress.options.paranoid, true);

    assert.equal(UserRefreshToken.tableName, 'user_refresh_tokens');
    assert.equal(UserRefreshToken.options.updatedAt, false);

    assert.equal(UserOtp.tableName, 'user_otps');
    assert.equal(UserOtp.options.updatedAt, false);
  });

  it('validates user IDs, phone numbers, and fullName inputs consistently', () => {
    const validUuid = '11111111-2222-4333-8444-555555555555';
    assert.equal(assertValidUserId(`  ${validUuid}  `), validUuid);
    assert.throws(
      () => assertValidUserId('not-a-uuid'),
      (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
    );

    assert.equal(normalizePhone(undefined), undefined);
    assert.equal(normalizePhone(null), null);
    assert.equal(normalizePhone('   '), null);
    assert.equal(normalizePhone(' +91 9876543210 '), '+91 9876543210');

    assert.equal(isValidPhone('+91 9876543210'), true);
    assert.equal(isValidPhone('9876543210'), true);
    assert.equal(isValidPhone('0123456789'), false);
    assert.equal(isValidPhone('12345'), false);
    assert.equal(isValidPhone('abc'), false);
    assert.equal(isValidPhone('+91-9876543210123456789'), false);

    assert.equal(normalizeFullName('  Jane Doe  '), 'Jane Doe');
    assert.equal(normalizeFullName('   '), null);
    assert.throws(
      () => normalizeFullName('a'.repeat(121)),
      (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
    );
  });

  it('serializes customer list items, addresses, recent orders, and details accurately', () => {
    const now = new Date('2026-11-30T10:00:00.000Z');
    const mockUser = {
      id: '11111111-2222-4333-8444-555555555555',
      email: 'customer@example.com',
      fullName: 'Aarav Patel',
      phone: '+919876543210',
      isEmailVerified: true,
      status: USER_STATUSES.SUSPENDED,
      lastLoginAt: now,
      created_at: now,
      updated_at: now,
    };

    const listItem = serializeCustomerListItem(mockUser, {
      orderCount: 3,
      paidOrderCount: 2,
      totalSpent: { INR: '2499.50', USD: '45.00' },
      lastOrderAt: now.toISOString(),
    });

    assert.equal(listItem.isBlocked, true);
    assert.equal(listItem.orderCount, 3);
    assert.equal(listItem.paidOrderCount, 2);
    assert.deepEqual(listItem.totalSpent, { INR: '2499.50', USD: '45.00' });

    const serializedAddress = serializeCustomerAddress({
      id: '22222222-2222-4333-8444-555555555555',
      label: 'home',
      fullName: 'Aarav Patel',
      phone: '+919876543210',
      addressLine1: '12 MG Road',
      addressLine2: null,
      landmark: 'Near Metro',
      city: 'Bengaluru',
      district: 'Bengaluru Urban',
      state: 'Karnataka',
      postalCode: '560001',
      country: 'IN',
      isDefault: true,
      created_at: now,
      updated_at: now,
    });
    assert.equal(serializedAddress.isDefault, true);
    assert.equal(serializedAddress.country, 'IN');

    const recentOrder = serializeCustomerRecentOrder(
      {
        id: '33333333-2222-4333-8444-555555555555',
        orderNumber: 'JPK-20261130-ABC123',
        status: 'confirmed',
        paymentMethod: 'razorpay',
        paymentStatus: 'paid',
        currency: 'INR',
        grandTotalAmount: '1499.00',
        created_at: now,
      },
      { itemCount: 2, totalUnits: 3 }
    );
    assert.equal(recentOrder.grandTotalAmount, '1499.00');
    assert.equal(recentOrder.totalUnits, 3);

    const detail = serializeCustomerDetail(mockUser, {
      addresses: [serializedAddress],
      activeSessionCount: 0,
      recentOrders: [recentOrder],
    });
    assert.equal(detail.addressCount, 1);
    assert.equal(detail.activeSessionCount, 0);
    assert.equal(detail.recentOrders.length, 1);
  });
});
