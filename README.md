# Japaika Admin Backend (`admin-backend/`)

Administrative and operations REST API for the standalone Japaika E-commerce platform, built with **Node.js (ES Modules)**, **Express 5**, **MySQL**, **Sequelize ORM**, **Multer (memory storage)**, and **Cloudinary**.

> **Migration Governance:** `user-backend/` is the designated owner of all shared MySQL migrations (`user-backend/migrations/`). `admin-backend/` consumes the shared schema without running separate migrations or `sequelize.sync({ force/alter })`.

---

## Setup

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Configure environment variables**:
   Create `.env` (using `.env.example` as a reference) with explicit values for:
   - **Core server & CORS:** `NODE_ENV`, `PORT`, `ADMIN_FRONTEND_URL`
   - **Shared MySQL database:** `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` (non-empty required in `production`)
   - **Admin JWT secrets:** `ADMIN_JWT_ACCESS_SECRET`, `ADMIN_JWT_REFRESH_SECRET` (minimum 32 random characters each, distinct, never shared with `user-backend`)
   - **Feature integrations (required when using each feature):** Cloudinary (`CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`), Razorpay (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`), and internal invoice proxy (`USER_BACKEND_INTERNAL_URL`, `INTERNAL_API_KEY` matching `user-backend`)
   - **Optional deployment settings:** `COOKIE_DOMAIN`, `TRUST_PROXY`

3. **Ensure shared MySQL migrations are applied** (from `../user-backend/`):
   ```bash
   npm run migrate
   ```

4. **Seed the initial Super Admin account** *(idempotent; prompts interactively for name, email, and password)*:
   ```bash
   npm run seed:super-admin
   ```

5. **Start the server** (listens on the configured `PORT`):
   ```bash
   npm run dev   # Development (nodemon)
   npm start     # Production (node)
   ```

---

## Automated Tests

Run all unit and integration tests:

```bash
npm test
```

---

## Implemented Endpoints (`/api/v1`)

| Method | Path | Auth / RBAC | Description |
|---|---|---|---|
| `GET` | `/api/v1/health` | Public | Service & MySQL connectivity check |
| `POST` | `/api/v1/auth/login` | Public | Email + Password admin login; sets `HttpOnly` JWT cookies |
| `POST` | `/api/v1/auth/refresh` | Refresh Cookie | Rotate refresh token & issue fresh access + refresh cookies |
| `POST` | `/api/v1/auth/logout` | Optional Cookie | Revoke current refresh token & clear auth cookies |
| `POST` | `/api/v1/auth/logout-all` | Access Cookie | Revoke all active refresh tokens for the admin |
| `GET` | `/api/v1/auth/me` | Access Cookie | Get currently authenticated admin profile, role & live `permissions[]` |
| `PATCH` | `/api/v1/auth/password` | Access Cookie | Change own password (verifies current password & rotates sessions) |
| `GET` | `/api/v1/admins/permissions` | `super_admin` | Master permission catalog grouped by module with UI dependency hints |
| `GET` | `/api/v1/admins/summary` | `super_admin` | Admin account counts by status and role |
| `GET` | `/api/v1/admins` | `super_admin` | Paginated admin directory with role, status, permission & search filters |
| `GET` | `/api/v1/admins/:id` | `super_admin` | Single admin detail with explicit permissions & active session count |
| `POST` | `/api/v1/admins` | `super_admin` | Create `super_admin` / `admin` / `employee` (`admin` & `employee` default to `[]`) |
| `PATCH` | `/api/v1/admins/:id` | `super_admin` | Update `fullName`, `role`, and/or `permissions` (demoted `super_admin` resets to `[]`) |
| `PUT` | `/api/v1/admins/:id/permissions` | `super_admin` | Explicitly assign granular permissions to an `admin` or `employee` |
| `PATCH` | `/api/v1/admins/:id/status` | `super_admin` | Activate or suspend admin account (revokes active sessions on suspend) |
| `POST` | `/api/v1/admins/:id/reset-password` | `super_admin` | Reset another admin's password and revoke active sessions |
| `POST` | `/api/v1/admins/:id/revoke-sessions` | `super_admin` | Force-revoke all active refresh sessions for an admin |
| `DELETE` | `/api/v1/admins/:id` | `super_admin` | Soft-archive admin account & revoke active sessions (last `super_admin` protected) |
| `GET` | `/api/v1/categories` | `categories:read` | List categories with pagination, search, filters, or `?tree=true` |
| `GET` | `/api/v1/categories/:id` | `categories:read` | Get single category with `parent` and `subcategories` |
| `POST` | `/api/v1/categories` | `categories:create` | Create category or subcategory (JSON or `multipart/form-data` with optional `mobileImage` & `desktopImage`) |
| `PATCH` | `/api/v1/categories/:id` | `categories:update` | Update category/subcategory or independently replace/remove Cloudinary `mobileImage` / `desktopImage` (`removeMobileImage`, `removeDesktopImage`) |
| `DELETE` | `/api/v1/categories/:id` | `categories:delete` | Soft-delete category (if no subcategories or non-deleted assigned products in `product_categories`) & delete both Cloudinary `mobileImage` & `desktopImage` |
| `GET` | `/api/v1/products` | `products:read` | Paginated product list with search, status, multi-category `?categoryId`, type, `isFeatured`, `isBestSeller`, `stockStatus`, & `country` (`IN` \| `US`) filters and `priceSummary` |
| `GET` | `/api/v1/products/:id` | `products:read` | Full product detail with `primaryCategoryId`, `categoryIds`, `category` (primary summary), `categories[]`, `shortDescription`, ordered rich-text `sections` (`[{ id, heading, content }]`), `taxes` (`IN`/`US`), variants (`prices` by country `IN`/`US`), unified `media` (images & videos), `isFeatured`, `isBestSeller`, `ratingSummary`, certificate & shipping |
| `POST` | `/api/v1/products` | `products:create` | Single-page product creation with multi-category `categoryIds` / `primaryCategoryId`, dynamic `sections`, regional `IN`/`US` pricing & `taxes` (Save Draft or Publish; JSON or `multipart/form-data` with `media` & `certificate`) |
| `PATCH` | `/api/v1/products/:id` | `products:update` | Update product metadata, multi-category assignments (`categoryIds` / `primaryCategoryId`), dynamic `sections`, `taxes`, `isFeatured`, `isBestSeller`, variant options & variants (including `IN`/`US` `prices`) |
| `PATCH` | `/api/v1/products/:id/status` | `products:publish` | Transition product status (`draft`, `active`, `archived`) with publish validation |
| `PATCH` | `/api/v1/products/:id/variants/:variantId/stock` | `inventory:update` | Update variant stock quantity, low-stock threshold, or active toggle |
| `DELETE` | `/api/v1/products/:id` | `products:delete` | Soft-delete product & variants and clean up Cloudinary media (`image` / `video`) & certificate |
| `POST` | `/api/v1/products/:id/media` | `products:media:manage` | Upload product gallery images & short videos (`japaika-ecom/products`, max 10 per product) |
| `PATCH` | `/api/v1/products/:id/media/:mediaId` | `products:media:manage` | Update media `altText`, `sortOrder`, or set `isPrimary: true` (images only) |
| `DELETE` | `/api/v1/products/:id/media/:mediaId` | `products:media:manage` | Delete product media item & auto-promote primary image |
| `PUT` | `/api/v1/products/:id/certificate` | `products:media:manage` | Upload or replace product certificate (image or PDF in `japaika-ecom/certificates`) |
| `DELETE` | `/api/v1/products/:id/certificate` | `products:media:manage` | Remove product certificate & delete Cloudinary asset |
| `GET` | `/api/v1/banners` | `banners:read` | List homepage banners with pagination, search, placement, active & scheduleStatus filters |
| `GET` | `/api/v1/banners/:id` | `banners:read` | Get single banner details including desktop/mobile images & schedule status |
| `POST` | `/api/v1/banners` | `banners:create` | Create banner (`multipart/form-data` with required `image` & optional `mobileImage` in `japaika-ecom/banners`) |
| `PATCH` | `/api/v1/banners/reorder` | `banners:update` | Atomically update `sortOrder` across multiple banners in one transaction |
| `PATCH` | `/api/v1/banners/:id` | `banners:update` | Update banner metadata, schedule, CTA, or replace/remove Cloudinary desktop/mobile images |
| `PATCH` | `/api/v1/banners/:id/status` | `banners:update` | Toggle banner `isActive` status |
| `DELETE` | `/api/v1/banners/:id` | `banners:delete` | Soft-delete banner & clean up desktop/mobile Cloudinary images |
| `GET` | `/api/v1/coupons` | `coupons:read` | List coupons with pagination, search, `visibility` (`public` \| `hidden`), `isActive`, & `status` filters |
| `GET` | `/api/v1/coupons/:id` | `coupons:read` | Get single coupon details including regional `INR`/`USD` thresholds |
| `POST` | `/api/v1/coupons` | `coupons:create` | Create percentage coupon (mandatory `INR`/`USD` minimums, optional paired caps, limit, expiry, & `public` \| `hidden` visibility) |
| `PATCH` | `/api/v1/coupons/:id` | `coupons:update` | Update coupon configuration (locks `code` once `redemptionCount > 0`) |
| `PATCH` | `/api/v1/coupons/:id/status` | `coupons:update` | Activate or deactivate coupon (`isActive`) |
| `DELETE` | `/api/v1/coupons/:id` | `coupons:delete` | Soft-delete coupon (`isActive = false`, `deleted_at = NOW()`) |
| `GET` | `/api/v1/shipping-settings` | `shipping:read` | List regional shipping settings (`IN` / `INR`, `US` / `USD`) |
| `GET` | `/api/v1/shipping-settings/:country` | `shipping:read` | Get shipping settings for a specific country (`IN` \| `US`) |
| `PATCH` | `/api/v1/shipping-settings/:country` | `shipping:update` | Update regional flat charge, free-shipping threshold, ETA days range & active status |
| `PATCH` | `/api/v1/shipping-settings/:country/status` | `shipping:update` | Activate or deactivate shipping for a country (`isActive`) |
| `GET` | `/api/v1/orders/summary` | `orders:read` | Operational order counts & currency-separated (`INR` / `USD`) paid revenue KPIs |
| `GET` | `/api/v1/orders` | `orders:read` | Paginated order list with search, status, paymentStatus, paymentMethod, country & date filters |
| `GET` | `/api/v1/orders/:id` | `orders:read` | Full order detail snapshot (by UUID or `orderNumber`) with customer, items, invoice info & allowed transitions |
| `GET` | `/api/v1/orders/:id/invoice` | `orders:invoice:read` | Retrieve structured GST/Export invoice JSON via `user-backend` internal invoice service (paid orders only) |
| `GET` | `/api/v1/orders/:id/invoice/pdf` | `orders:invoice:read` | Stream identical A4 PDF invoice (`?disposition=attachment \| inline`) generated by `user-backend` |
| `PATCH` | `/api/v1/orders/:id/status` | `orders:status:update` | Advance fulfillment status (`confirmed` → `processing` → `packed` → `shipped` → `delivered`) |
| `PATCH` | `/api/v1/orders/:id/tracking` | `orders:tracking:update` | Update courier partner, AWB number & `http(s)://` tracking URL |
| `PATCH` | `/api/v1/orders/:id/payment-status` | `orders:payment:update` | Controlled payment status transitions (`pending` / `failed` / `paid` / `refund_pending`) |
| `POST` | `/api/v1/orders/:id/sync-payment` | `orders:payment:update` | Reconcile payment status against Razorpay Orders Payments API |
| `POST` | `/api/v1/orders/:id/cancel` | `orders:cancel` | Cancel pre-shipment order with reason, atomic stock/coupon restoration & `paid → refund_pending` |
| `POST` | `/api/v1/orders/:id/refund` | `orders:refund` | Execute live Razorpay refund or record manual full/partial refund with concurrency guard |
| `GET` | `/api/v1/users/summary` | `users:read` | Customer summary counts (total, active, blocked, verified, with-orders) |
| `GET` | `/api/v1/users` | `users:read` | Paginated customer directory with search, status, email verification, `hasOrders` & multi-currency spend aggregates |
| `GET` | `/api/v1/users/:id` | `users:read` | Customer profile with saved addresses, active session count, order KPIs & latest 10 orders |
| `PATCH` | `/api/v1/users/:id` | `users:update` | Update editable customer contact fields (`fullName`, `phone`) with audit log |
| `POST` | `/api/v1/users/:id/block` | `users:block` | Block (`suspended`) customer account with reason and atomically revoke refresh tokens & pending OTPs |
| `POST` | `/api/v1/users/:id/unblock` | `users:block` | Unblock (`active`) customer account while keeping historically revoked sessions revoked |
| `GET` | `/api/v1/legal-pages/summary` | `legal:read` | Legal pages summary counts (`totalPages`, `publishedPages`, `draftPages`) |
| `GET` | `/api/v1/legal-pages` | `legal:read` | Paginated dynamic legal pages directory with `search`, `status`, plain-text excerpts & sorting |
| `PATCH` | `/api/v1/legal-pages/reorder` | `legal:update` | Atomically update `sortOrder` across multiple legal pages in one transaction |
| `GET` | `/api/v1/legal-pages/:id` | `legal:read` | Get full legal page details including sanitized rich-text HTML content |
| `POST` | `/api/v1/legal-pages` | `legal:create` | Create dynamic legal page (custom title, slug, sanitized rich-text HTML; direct publish requires `legal:publish`) |
| `PATCH` | `/api/v1/legal-pages/:id` | `legal:update` | Update legal page title, slug, content, summary, sort order, or SEO metadata |
| `PATCH` | `/api/v1/legal-pages/:id/status` | `legal:publish` | Publish draft legal page (`published`) or revert live page back to `draft` |
| `DELETE` | `/api/v1/legal-pages/:id` | `legal:delete` | Soft-delete legal page (`paranoid: true`) and release its slug for future reuse |
| `GET` | `/api/v1/faqs/summary` | `faqs:read` | FAQ summary counts (`totalFaqs`, `publishedFaqs`, `draftFaqs`, `uncategorizedFaqs`) & dynamic `categories[]` |
| `GET` | `/api/v1/faqs` | `faqs:read` | Paginated dynamic FAQs directory with `search`, `status`, `category`, `uncategorized`, excerpts & sorting |
| `PATCH` | `/api/v1/faqs/reorder` | `faqs:update` | Atomically update `sortOrder` across multiple FAQs in one transaction |
| `GET` | `/api/v1/faqs/:id` | `faqs:read` | Get full FAQ details including sanitized rich-text HTML `answer` |
| `POST` | `/api/v1/faqs` | `faqs:create` | Create FAQ (custom question, sanitized answer & optional category; direct publish requires `faqs:publish`) |
| `PATCH` | `/api/v1/faqs/:id` | `faqs:update` | Update FAQ question, answer, optional category, or display sort order |
| `PATCH` | `/api/v1/faqs/:id/status` | `faqs:publish` | Publish draft FAQ (`published`) or revert live FAQ back to `draft` |
| `DELETE` | `/api/v1/faqs/:id` | `faqs:delete` | Soft-delete FAQ (`paranoid: true`) |
| `GET` | `/api/v1/reviews/summary` | `reviews:read` | Review moderation KPIs (`pending`/`approved`/`rejected`, `customer`/`admin`, verified, with-images) & star rating summary (`?productId` optional) |
| `GET` | `/api/v1/reviews` | `reviews:read` | Paginated reviews directory with `search`, `productId`, `userId`, `orderId`, `status`, `source`, `rating`, `verifiedOnly`, `withImages` & sorting |
| `GET` | `/api/v1/reviews/:id` | `reviews:read` | Full review detail including product, customer, order, images, internal `moderationNote` & admin attribution |
| `POST` | `/api/v1/reviews` | `reviews:create` | Add genuine customer review (`source: 'admin'`; JSON or `multipart/form-data` with up to 5 `images`; direct `approved`/`rejected` requires `reviews:moderate`) |
| `PATCH` | `/api/v1/reviews/:id` | `reviews:update` | Edit admin-added (`source: 'admin'`) review (JSON or `multipart/form-data`); blocks customer review edits with `400 REVIEW_CONTENT_LOCKED` |
| `PATCH` | `/api/v1/reviews/:id/status` | `reviews:moderate` | Moderate any review (`pending` / `approved` / `rejected`) with optional internal `moderationNote` & actor attribution |
| `DELETE` | `/api/v1/reviews/:id` | `reviews:delete` | Soft-delete review (`paranoid: true`) and clean up `japaika-ecom/reviews` Cloudinary assets best-effort |
| `GET` | `/api/v1/dashboard` | Authenticated (`requireAdminAuth`) | Operational dashboard overview (`preset`/`dateFrom`/`dateTo`/`country`/`limit`): permission-scoped `orders` (separate `INR`/`USD` `netRevenue` & trends, `statusBreakdown`, units-sold `bestSellingProducts`, date-independent `recentOrders`), `inventory` product counts & `customers` total count |
