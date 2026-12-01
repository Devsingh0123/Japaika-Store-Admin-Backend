import { DataTypes } from 'sequelize';

export const FAQ_STATUSES = Object.freeze({
  DRAFT: 'draft',
  PUBLISHED: 'published',
});

export const ALL_FAQ_STATUSES = Object.freeze(Object.values(FAQ_STATUSES));

export default function defineFaqModel(sequelize) {
  return sequelize.define(
    'Faq',
    {
      id: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        primaryKey: true,
        allowNull: false,
      },
      category: {
        type: DataTypes.STRING(100),
        allowNull: true,
        defaultValue: null,
      },
      question: {
        type: DataTypes.STRING(300),
        allowNull: false,
      },
      answer: {
        type: DataTypes.TEXT,
        allowNull: false,
      },
      status: {
        type: DataTypes.ENUM(...ALL_FAQ_STATUSES),
        allowNull: false,
        defaultValue: FAQ_STATUSES.DRAFT,
      },
      sortOrder: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'sort_order',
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
      tableName: 'faqs',
      timestamps: true,
      paranoid: true,
      underscored: true,
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      deletedAt: 'deleted_at',
    }
  );
}
