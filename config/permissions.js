export const PERMISSION_CATALOG = Object.freeze([
  Object.freeze({
    key: 'categories:read',
    module: 'categories',
    moduleLabel: 'Categories',
    label: 'View Categories',
    description: 'View category directory, hierarchy tree, and category details.',
    requires: Object.freeze([]),
  }),
  Object.freeze({
    key: 'categories:create',
    module: 'categories',
    moduleLabel: 'Categories',
    label: 'Create Categories',
    description: 'Create new top-level categories and subcategories.',
    requires: Object.freeze(['categories:read']),
  }),
  Object.freeze({
    key: 'categories:update',
    module: 'categories',
    moduleLabel: 'Categories',
    label: 'Edit Categories',
    description: 'Update category details, display order, active state, and images.',
    requires: Object.freeze(['categories:read']),
  }),
  Object.freeze({
    key: 'categories:delete',
    module: 'categories',
    moduleLabel: 'Categories',
    label: 'Delete Categories',
    description: 'Soft-delete unused categories and remove their Cloudinary images.',
    requires: Object.freeze(['categories:read']),
  }),
  Object.freeze({
    key: 'products:read',
    module: 'products',
    moduleLabel: 'Products & Media',
    label: 'View Products',
    description: 'View product listings, regional pricing, variants, media, and certificates.',
    requires: Object.freeze([]),
  }),
  Object.freeze({
    key: 'products:create',
    module: 'products',
    moduleLabel: 'Products & Media',
    label: 'Create Products',
    description: 'Create draft or active simple and variant products.',
    requires: Object.freeze(['products:read', 'categories:read']),
  }),
  Object.freeze({
    key: 'products:update',
    module: 'products',
    moduleLabel: 'Products & Media',
    label: 'Edit Products',
    description: 'Update product metadata, variants, regional pricing, and specifications.',
    requires: Object.freeze(['products:read']),
  }),
  Object.freeze({
    key: 'products:publish',
    module: 'products',
    moduleLabel: 'Products & Media',
    label: 'Publish & Archive Products',
    description: 'Change product status between draft, active, and archived.',
    requires: Object.freeze(['products:read']),
  }),
  Object.freeze({
    key: 'products:media:manage',
    module: 'products',
    moduleLabel: 'Products & Media',
    label: 'Manage Product Media & Certificates',
    description: 'Upload, reorder, set primary image, and delete gallery media or certificates.',
    requires: Object.freeze(['products:read']),
  }),
  Object.freeze({
    key: 'products:delete',
    module: 'products',
    moduleLabel: 'Products & Media',
    label: 'Delete Products',
    description: 'Soft-delete products and remove associated Cloudinary media assets.',
    requires: Object.freeze(['products:read']),
  }),
  Object.freeze({
    key: 'inventory:update',
    module: 'inventory',
    moduleLabel: 'Inventory & Stock',
    label: 'Update Variant Stock',
    description: 'Adjust stock counts, low-stock thresholds, and variant availability.',
    requires: Object.freeze(['products:read']),
  }),
  Object.freeze({
    key: 'banners:read',
    module: 'banners',
    moduleLabel: 'Homepage Banners',
    label: 'View Banners',
    description: 'View homepage hero and promotional banners and live schedule status.',
    requires: Object.freeze([]),
  }),
  Object.freeze({
    key: 'banners:create',
    module: 'banners',
    moduleLabel: 'Homepage Banners',
    label: 'Create Banners',
    description: 'Create homepage banners with desktop and mobile images.',
    requires: Object.freeze(['banners:read']),
  }),
  Object.freeze({
    key: 'banners:update',
    module: 'banners',
    moduleLabel: 'Homepage Banners',
    label: 'Edit & Reorder Banners',
    description: 'Edit banner content, scheduling, display order, and active toggle.',
    requires: Object.freeze(['banners:read']),
  }),
  Object.freeze({
    key: 'banners:delete',
    module: 'banners',
    moduleLabel: 'Homepage Banners',
    label: 'Delete Banners',
    description: 'Soft-delete homepage banners and clean up banner images.',
    requires: Object.freeze(['banners:read']),
  }),
  Object.freeze({
    key: 'coupons:read',
    module: 'coupons',
    moduleLabel: 'Coupons & Promotions',
    label: 'View Coupons',
    description: 'View promotional coupons, regional thresholds, and redemption counts.',
    requires: Object.freeze([]),
  }),
  Object.freeze({
    key: 'coupons:create',
    module: 'coupons',
    moduleLabel: 'Coupons & Promotions',
    label: 'Create Coupons',
    description: 'Create percentage discount coupons for INR and USD markets.',
    requires: Object.freeze(['coupons:read']),
  }),
  Object.freeze({
    key: 'coupons:update',
    module: 'coupons',
    moduleLabel: 'Coupons & Promotions',
    label: 'Edit Coupons',
    description: 'Update coupon limits, thresholds, visibility, and active status.',
    requires: Object.freeze(['coupons:read']),
  }),
  Object.freeze({
    key: 'coupons:delete',
    module: 'coupons',
    moduleLabel: 'Coupons & Promotions',
    label: 'Delete Coupons',
    description: 'Deactivate and soft-delete coupons.',
    requires: Object.freeze(['coupons:read']),
  }),
  Object.freeze({
    key: 'shipping:read',
    module: 'shipping',
    moduleLabel: 'Shipping Settings',
    label: 'View Shipping Settings',
    description: 'View country-wise flat shipping rates, thresholds, and delivery windows.',
    requires: Object.freeze([]),
  }),
  Object.freeze({
    key: 'shipping:update',
    module: 'shipping',
    moduleLabel: 'Shipping Settings',
    label: 'Edit Shipping Settings',
    description: 'Update regional shipping rates, free-shipping thresholds, and active status.',
    requires: Object.freeze(['shipping:read']),
  }),
  Object.freeze({
    key: 'orders:read',
    module: 'orders',
    moduleLabel: 'Orders & Fulfillment',
    label: 'View Orders & KPIs',
    description: 'View order summary KPIs, paginated order list, and full order details.',
    requires: Object.freeze([]),
  }),
  Object.freeze({
    key: 'orders:invoice:read',
    module: 'orders',
    moduleLabel: 'Orders & Fulfillment',
    label: 'View & Download Invoices',
    description: 'Inspect order GST/Export invoice JSON and download A4 PDF invoices.',
    requires: Object.freeze(['orders:read']),
  }),
  Object.freeze({
    key: 'orders:status:update',
    module: 'orders',
    moduleLabel: 'Orders & Fulfillment',
    label: 'Update Fulfillment Status',
    description: 'Advance orders through confirmed, processing, packed, shipped, and delivered states.',
    requires: Object.freeze(['orders:read']),
  }),
  Object.freeze({
    key: 'orders:tracking:update',
    module: 'orders',
    moduleLabel: 'Orders & Fulfillment',
    label: 'Manage Shipment Tracking',
    description: 'Add or update courier partner name, AWB number, and tracking URL.',
    requires: Object.freeze(['orders:read']),
  }),
  Object.freeze({
    key: 'orders:payment:update',
    module: 'orders',
    moduleLabel: 'Orders & Fulfillment',
    label: 'Manage & Sync Payments',
    description: 'Update controlled payment statuses and reconcile payments via Razorpay API.',
    requires: Object.freeze(['orders:read']),
  }),
  Object.freeze({
    key: 'orders:cancel',
    module: 'orders',
    moduleLabel: 'Orders & Fulfillment',
    label: 'Cancel Orders',
    description: 'Cancel eligible pre-shipment orders with atomic stock and coupon restoration.',
    requires: Object.freeze(['orders:read']),
  }),
  Object.freeze({
    key: 'orders:refund',
    module: 'orders',
    moduleLabel: 'Orders & Fulfillment',
    label: 'Issue Refunds',
    description: 'Initiate live Razorpay refunds or record manual full and partial refunds.',
    requires: Object.freeze(['orders:read']),
  }),
  Object.freeze({
    key: 'users:read',
    module: 'users',
    moduleLabel: 'Customer Management',
    label: 'View Customers',
    description: 'View customer accounts, summary metrics, saved addresses, order history, and active session counts.',
    requires: Object.freeze([]),
  }),
  Object.freeze({
    key: 'users:update',
    module: 'users',
    moduleLabel: 'Customer Management',
    label: 'Edit Customers',
    description: 'Update editable customer contact details such as full name and phone number.',
    requires: Object.freeze(['users:read']),
  }),
  Object.freeze({
    key: 'users:block',
    module: 'users',
    moduleLabel: 'Customer Management',
    label: 'Block & Unblock Customers',
    description: 'Suspend or reactivate customer accounts and immediately revoke active sessions and pending OTPs.',
    requires: Object.freeze(['users:read']),
  }),
]);

export const ALL_PERMISSION_KEYS = Object.freeze(PERMISSION_CATALOG.map((item) => item.key));
export const PERMISSION_SET = new Set(ALL_PERMISSION_KEYS);

export const PERMISSION_MODULES = Object.freeze(
  Array.from(
    PERMISSION_CATALOG.reduce((map, item) => {
      if (!map.has(item.module)) {
        map.set(item.module, {
          module: item.module,
          moduleLabel: item.moduleLabel,
          permissions: [],
        });
      }
      map.get(item.module).permissions.push({
        key: item.key,
        label: item.label,
        description: item.description,
        requires: [...item.requires],
      });
      return map;
    }, new Map()).values()
  ).map((group) =>
    Object.freeze({
      ...group,
      permissions: Object.freeze(group.permissions.map((p) => Object.freeze(p))),
    })
  )
);

export function isValidPermissionKey(key) {
  return typeof key === 'string' && PERMISSION_SET.has(key);
}
