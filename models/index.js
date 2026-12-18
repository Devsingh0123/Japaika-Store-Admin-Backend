import sequelize from '../config/database.js';
import defineAdminModel, {
  ADMIN_ROLES,
  ALL_ADMIN_ROLES,
  ADMIN_STATUSES,
  ALL_ADMIN_STATUSES,
} from './admin.model.js';
import defineAdminRefreshTokenModel from './adminRefreshToken.model.js';
import defineCategoryModel from './category.model.js';
import defineProductCategoryModel from './productCategory.model.js';
import defineProductModel, {
  PRODUCT_TYPES,
  ALL_PRODUCT_TYPES,
  PRODUCT_STATUSES,
  ALL_PRODUCT_STATUSES,
} from './product.model.js';
import defineProductVariantModel, {
  SUPPORTED_MARKETS,
  SUPPORTED_COUNTRIES,
  DEFAULT_COUNTRY,
  DEFAULT_TAX_LABELS,
  createDefaultProductTaxes,
} from './productVariant.model.js';
import defineProductMediaModel, {
  PRODUCT_MEDIA_TYPES,
  ALL_PRODUCT_MEDIA_TYPES,
} from './productMedia.model.js';
import defineBannerModel, {
  BANNER_PLACEMENTS,
  ALL_BANNER_PLACEMENTS,
} from './banner.model.js';
import defineCouponModel, {
  COUPON_VISIBILITIES,
  ALL_COUPON_VISIBILITIES,
} from './coupon.model.js';
import defineUserModel, { USER_STATUSES, ALL_USER_STATUSES } from './user.model.js';
import defineUserAddressModel, { ADDRESS_LABELS } from './userAddress.model.js';
import defineUserRefreshTokenModel from './userRefreshToken.model.js';
import defineUserOtpModel from './userOtp.model.js';
import defineShippingSettingModel from './shippingSetting.model.js';
import defineOrderModel, {
  ORDER_STATUSES,
  ALL_ORDER_STATUSES,
  PAYMENT_METHODS,
  ALL_PAYMENT_METHODS,
  PAYMENT_STATUSES,
  ALL_PAYMENT_STATUSES,
  CANCELLED_BY_ACTORS,
  ALL_CANCELLED_BY_ACTORS,
} from './order.model.js';
import defineOrderItemModel from './orderItem.model.js';
import defineLegalPageModel, {
  LEGAL_PAGE_STATUSES,
  ALL_LEGAL_PAGE_STATUSES,
} from './legalPage.model.js';
import defineFaqModel, { FAQ_STATUSES, ALL_FAQ_STATUSES } from './faq.model.js';
import defineReviewModel, {
  REVIEW_SOURCES,
  ALL_REVIEW_SOURCES,
  REVIEW_STATUSES,
  ALL_REVIEW_STATUSES,
} from './review.model.js';

const Admin = defineAdminModel(sequelize);
const AdminRefreshToken = defineAdminRefreshTokenModel(sequelize);
const Category = defineCategoryModel(sequelize);
const ProductCategory = defineProductCategoryModel(sequelize);
const Product = defineProductModel(sequelize);
const ProductVariant = defineProductVariantModel(sequelize);
const ProductMedia = defineProductMediaModel(sequelize);
const Banner = defineBannerModel(sequelize);
const Coupon = defineCouponModel(sequelize);
const User = defineUserModel(sequelize);
const UserAddress = defineUserAddressModel(sequelize);
const UserRefreshToken = defineUserRefreshTokenModel(sequelize);
const UserOtp = defineUserOtpModel(sequelize);
const ShippingSetting = defineShippingSettingModel(sequelize);
const Order = defineOrderModel(sequelize);
const OrderItem = defineOrderItemModel(sequelize);
const LegalPage = defineLegalPageModel(sequelize);
const Faq = defineFaqModel(sequelize);
const Review = defineReviewModel(sequelize);

Admin.hasMany(AdminRefreshToken, {
  foreignKey: { name: 'adminId', field: 'admin_id' },
  as: 'refreshTokens',
});

AdminRefreshToken.belongsTo(Admin, {
  foreignKey: { name: 'adminId', field: 'admin_id' },
  as: 'admin',
});

Category.belongsTo(Category, {
  foreignKey: { name: 'parentId', field: 'parent_id' },
  as: 'parent',
});

Category.hasMany(Category, {
  foreignKey: { name: 'parentId', field: 'parent_id' },
  as: 'subcategories',
});

Product.belongsToMany(Category, {
  through: ProductCategory,
  foreignKey: { name: 'productId', field: 'product_id' },
  otherKey: { name: 'categoryId', field: 'category_id' },
  as: 'categories',
});

Category.belongsToMany(Product, {
  through: ProductCategory,
  foreignKey: { name: 'categoryId', field: 'category_id' },
  otherKey: { name: 'productId', field: 'product_id' },
  as: 'products',
});

Product.hasMany(ProductCategory, {
  foreignKey: { name: 'productId', field: 'product_id' },
  as: 'categoryLinks',
});

ProductCategory.belongsTo(Product, {
  foreignKey: { name: 'productId', field: 'product_id' },
  as: 'product',
});

Category.hasMany(ProductCategory, {
  foreignKey: { name: 'categoryId', field: 'category_id' },
  as: 'productLinks',
});

ProductCategory.belongsTo(Category, {
  foreignKey: { name: 'categoryId', field: 'category_id' },
  as: 'category',
});

Product.hasMany(ProductVariant, {
  foreignKey: { name: 'productId', field: 'product_id' },
  as: 'variants',
});

ProductVariant.belongsTo(Product, {
  foreignKey: { name: 'productId', field: 'product_id' },
  as: 'product',
});

Product.hasMany(ProductMedia, {
  foreignKey: { name: 'productId', field: 'product_id' },
  as: 'media',
});

ProductMedia.belongsTo(Product, {
  foreignKey: { name: 'productId', field: 'product_id' },
  as: 'product',
});

User.hasMany(Order, {
  foreignKey: { name: 'userId', field: 'user_id' },
  as: 'orders',
});

Order.belongsTo(User, {
  foreignKey: { name: 'userId', field: 'user_id' },
  as: 'user',
});

User.hasMany(UserAddress, {
  foreignKey: { name: 'userId', field: 'user_id' },
  as: 'addresses',
});

UserAddress.belongsTo(User, {
  foreignKey: { name: 'userId', field: 'user_id' },
  as: 'user',
});

User.hasMany(UserRefreshToken, {
  foreignKey: { name: 'userId', field: 'user_id' },
  as: 'refreshTokens',
});

UserRefreshToken.belongsTo(User, {
  foreignKey: { name: 'userId', field: 'user_id' },
  as: 'user',
});

Coupon.hasMany(Order, {
  foreignKey: { name: 'couponId', field: 'coupon_id' },
  as: 'orders',
});

Order.belongsTo(Coupon, {
  foreignKey: { name: 'couponId', field: 'coupon_id' },
  as: 'coupon',
});

Order.hasMany(OrderItem, {
  foreignKey: { name: 'orderId', field: 'order_id' },
  as: 'items',
});

OrderItem.belongsTo(Order, {
  foreignKey: { name: 'orderId', field: 'order_id' },
  as: 'order',
});

Admin.hasMany(LegalPage, {
  foreignKey: { name: 'createdByAdminId', field: 'created_by_admin_id' },
  as: 'createdLegalPages',
});

LegalPage.belongsTo(Admin, {
  foreignKey: { name: 'createdByAdminId', field: 'created_by_admin_id' },
  as: 'createdByAdmin',
});

Admin.hasMany(LegalPage, {
  foreignKey: { name: 'updatedByAdminId', field: 'updated_by_admin_id' },
  as: 'updatedLegalPages',
});

LegalPage.belongsTo(Admin, {
  foreignKey: { name: 'updatedByAdminId', field: 'updated_by_admin_id' },
  as: 'updatedByAdmin',
});

Admin.hasMany(Faq, {
  foreignKey: { name: 'createdByAdminId', field: 'created_by_admin_id' },
  as: 'createdFaqs',
});

Faq.belongsTo(Admin, {
  foreignKey: { name: 'createdByAdminId', field: 'created_by_admin_id' },
  as: 'createdByAdmin',
});

Admin.hasMany(Faq, {
  foreignKey: { name: 'updatedByAdminId', field: 'updated_by_admin_id' },
  as: 'updatedFaqs',
});

Faq.belongsTo(Admin, {
  foreignKey: { name: 'updatedByAdminId', field: 'updated_by_admin_id' },
  as: 'updatedByAdmin',
});

Product.hasMany(Review, {
  foreignKey: { name: 'productId', field: 'product_id' },
  as: 'reviews',
});

Review.belongsTo(Product, {
  foreignKey: { name: 'productId', field: 'product_id' },
  as: 'product',
});

User.hasMany(Review, {
  foreignKey: { name: 'userId', field: 'user_id' },
  as: 'reviews',
});

Review.belongsTo(User, {
  foreignKey: { name: 'userId', field: 'user_id' },
  as: 'user',
});

Order.hasMany(Review, {
  foreignKey: { name: 'orderId', field: 'order_id' },
  as: 'reviews',
});

Review.belongsTo(Order, {
  foreignKey: { name: 'orderId', field: 'order_id' },
  as: 'order',
});

Admin.hasMany(Review, {
  foreignKey: { name: 'moderatedByAdminId', field: 'moderated_by_admin_id' },
  as: 'moderatedReviews',
});

Review.belongsTo(Admin, {
  foreignKey: { name: 'moderatedByAdminId', field: 'moderated_by_admin_id' },
  as: 'moderatedByAdmin',
});

Admin.hasMany(Review, {
  foreignKey: { name: 'createdByAdminId', field: 'created_by_admin_id' },
  as: 'createdReviews',
});

Review.belongsTo(Admin, {
  foreignKey: { name: 'createdByAdminId', field: 'created_by_admin_id' },
  as: 'createdByAdmin',
});

Admin.hasMany(Review, {
  foreignKey: { name: 'updatedByAdminId', field: 'updated_by_admin_id' },
  as: 'updatedReviews',
});

Review.belongsTo(Admin, {
  foreignKey: { name: 'updatedByAdminId', field: 'updated_by_admin_id' },
  as: 'updatedByAdmin',
});

export {
  sequelize,
  Admin,
  AdminRefreshToken,
  Category,
  ProductCategory,
  Product,
  ProductVariant,
  ProductMedia,
  Banner,
  Coupon,
  User,
  UserAddress,
  UserRefreshToken,
  UserOtp,
  ShippingSetting,
  Order,
  OrderItem,
  LegalPage,
  LEGAL_PAGE_STATUSES,
  ALL_LEGAL_PAGE_STATUSES,
  Faq,
  FAQ_STATUSES,
  ALL_FAQ_STATUSES,
  Review,
  REVIEW_SOURCES,
  ALL_REVIEW_SOURCES,
  REVIEW_STATUSES,
  ALL_REVIEW_STATUSES,
  USER_STATUSES,
  ALL_USER_STATUSES,
  ADDRESS_LABELS,
  ADMIN_ROLES,
  ALL_ADMIN_ROLES,
  ADMIN_STATUSES,
  ALL_ADMIN_STATUSES,
  PRODUCT_TYPES,
  ALL_PRODUCT_TYPES,
  PRODUCT_STATUSES,
  ALL_PRODUCT_STATUSES,
  PRODUCT_MEDIA_TYPES,
  ALL_PRODUCT_MEDIA_TYPES,
  SUPPORTED_MARKETS,
  SUPPORTED_COUNTRIES,
  DEFAULT_COUNTRY,
  DEFAULT_TAX_LABELS,
  createDefaultProductTaxes,
  BANNER_PLACEMENTS,
  ALL_BANNER_PLACEMENTS,
  COUPON_VISIBILITIES,
  ALL_COUPON_VISIBILITIES,
  ORDER_STATUSES,
  ALL_ORDER_STATUSES,
  PAYMENT_METHODS,
  ALL_PAYMENT_METHODS,
  PAYMENT_STATUSES,
  ALL_PAYMENT_STATUSES,
  CANCELLED_BY_ACTORS,
  ALL_CANCELLED_BY_ACTORS,
};

export default {
  sequelize,
  Admin,
  AdminRefreshToken,
  Category,
  ProductCategory,
  Product,
  ProductVariant,
  ProductMedia,
  Banner,
  Coupon,
  User,
  UserAddress,
  UserRefreshToken,
  UserOtp,
  ShippingSetting,
  Order,
  OrderItem,
  LegalPage,
  LEGAL_PAGE_STATUSES,
  ALL_LEGAL_PAGE_STATUSES,
  Faq,
  FAQ_STATUSES,
  ALL_FAQ_STATUSES,
  Review,
  REVIEW_SOURCES,
  ALL_REVIEW_SOURCES,
  REVIEW_STATUSES,
  ALL_REVIEW_STATUSES,
  USER_STATUSES,
  ALL_USER_STATUSES,
  ADDRESS_LABELS,
  ADMIN_ROLES,
  ALL_ADMIN_ROLES,
  ADMIN_STATUSES,
  ALL_ADMIN_STATUSES,
  PRODUCT_TYPES,
  ALL_PRODUCT_TYPES,
  PRODUCT_STATUSES,
  ALL_PRODUCT_STATUSES,
  PRODUCT_MEDIA_TYPES,
  ALL_PRODUCT_MEDIA_TYPES,
  SUPPORTED_MARKETS,
  SUPPORTED_COUNTRIES,
  DEFAULT_COUNTRY,
  DEFAULT_TAX_LABELS,
  createDefaultProductTaxes,
  BANNER_PLACEMENTS,
  ALL_BANNER_PLACEMENTS,
  COUPON_VISIBILITIES,
  ALL_COUPON_VISIBILITIES,
  ORDER_STATUSES,
  ALL_ORDER_STATUSES,
  PAYMENT_METHODS,
  ALL_PAYMENT_METHODS,
  PAYMENT_STATUSES,
  ALL_PAYMENT_STATUSES,
  CANCELLED_BY_ACTORS,
  ALL_CANCELLED_BY_ACTORS,
};
