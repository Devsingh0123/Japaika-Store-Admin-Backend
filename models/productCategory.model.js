import { DataTypes } from 'sequelize';

export default function defineProductCategoryModel(sequelize) {
  return sequelize.define(
    'ProductCategory',
    {
      productId: {
        type: DataTypes.UUID,
        primaryKey: true,
        allowNull: false,
        field: 'product_id',
      },
      categoryId: {
        type: DataTypes.UUID,
        primaryKey: true,
        allowNull: false,
        field: 'category_id',
      },
      isPrimary: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
        field: 'is_primary',
      },
    },
    {
      tableName: 'product_categories',
      timestamps: true,
      createdAt: 'created_at',
      updatedAt: false,
      underscored: true,
    }
  );
}
