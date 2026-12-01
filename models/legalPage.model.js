import { DataTypes } from 'sequelize';

export const LEGAL_PAGE_STATUSES = Object.freeze({
  DRAFT: 'draft',
  PUBLISHED: 'published',
});

export const ALL_LEGAL_PAGE_STATUSES = Object.freeze(Object.values(LEGAL_PAGE_STATUSES));

export default function defineLegalPageModel(sequelize) {
  return sequelize.define(
    'LegalPage',
    {
      id: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        primaryKey: true,
        allowNull: false,
      },
      title: {
        type: DataTypes.STRING(160),
        allowNull: false,
      },
      slug: {
        type: DataTypes.STRING(160),
        allowNull: false,
        unique: true,
      },
      summary: {
        type: DataTypes.STRING(320),
        allowNull: true,
        defaultValue: null,
      },
      content: {
        type: DataTypes.TEXT('medium'),
        allowNull: false,
      },
      status: {
        type: DataTypes.ENUM(...ALL_LEGAL_PAGE_STATUSES),
        allowNull: false,
        defaultValue: LEGAL_PAGE_STATUSES.DRAFT,
      },
      sortOrder: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'sort_order',
      },
      seoTitle: {
        type: DataTypes.STRING(160),
        allowNull: true,
        defaultValue: null,
        field: 'seo_title',
      },
      seoDescription: {
        type: DataTypes.STRING(320),
        allowNull: true,
        defaultValue: null,
        field: 'seo_description',
      },
      publishedAt: {
        type: DataTypes.DATE,
        allowNull: true,
        defaultValue: null,
        field: 'published_at',
      },
      createdByAdminId: {
        type: DataTypes.UUID,
        allowNull: true,
        defaultValue: null,
        field: 'created_by_admin_id',
      },
      updatedByAdminId: {
        type: DataTypes.UUID,
        allowNull: true,
        defaultValue: null,
        field: 'updated_by_admin_id',
      },
    },
    {
      tableName: 'legal_pages',
      timestamps: true,
      paranoid: true,
      underscored: true,
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      deletedAt: 'deleted_at',
    }
  );
}
