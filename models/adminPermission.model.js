import { DataTypes } from 'sequelize';

export default function defineAdminPermissionModel(sequelize) {
  return sequelize.define(
    'AdminPermission',
    {
      id: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        primaryKey: true,
        allowNull: false,
      },
      adminId: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'admin_id',
      },
      permissionKey: {
        type: DataTypes.STRING(80),
        allowNull: false,
        field: 'permission_key',
      },
    },
    {
      tableName: 'admin_permissions',
      timestamps: true,
      updatedAt: false,
      underscored: true,
      createdAt: 'created_at',
    }
  );
}
