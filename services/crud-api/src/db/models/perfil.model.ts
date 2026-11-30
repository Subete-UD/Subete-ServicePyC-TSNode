import {
  DataTypes,
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
} from 'sequelize';
import { sequelize } from '../sequelize.js';

export const ROLES = ['pasajero', 'conductor', 'ambos'] as const;
export type Rol = (typeof ROLES)[number];

/**
 * Modelo Perfil ↔ tabla `perfiles`.
 *
 * | Atributo  | Columna    | Tipo        | Restricción                          |
 * |-----------|------------|-------------|--------------------------------------|
 * | id        | id         | text        | PK, generado en la base (usr-13…)    |
 * | nombre    | nombre     | text        | 2 a 80 caracteres                    |
 * | correo    | correo     | text        | único sin distinguir mayúsculas      |
 * | rol       | rol        | text        | pasajero, conductor o ambos          |
 * | activo    | activo     | boolean     | false = desactivado (DELETE)         |
 * | creadoEn  | creado_en  | timestamptz | lo pone la base                      |
 */
export class Perfil extends Model<InferAttributes<Perfil>, InferCreationAttributes<Perfil>> {
  declare id: CreationOptional<string>;
  declare nombre: string;
  declare correo: string;
  declare rol: Rol;
  declare activo: CreationOptional<boolean>;
  declare creadoEn: CreationOptional<Date>;
}

Perfil.init(
  {
    id: {
      type: DataTypes.TEXT,
      primaryKey: true,
      // Lo genera la base con siguiente_id_perfil() (migración 0001): usr-13, usr-14…
      defaultValue: sequelize.fn('siguiente_id_perfil'),
    },
    nombre: {
      type: DataTypes.TEXT,
      allowNull: false,
      validate: { len: [2, 80] },
    },
    correo: {
      type: DataTypes.TEXT,
      allowNull: false,
      validate: { isEmail: true },
    },
    rol: {
      type: DataTypes.TEXT,
      allowNull: false,
      validate: { isIn: [ROLES as unknown as string[]] },
    },
    activo: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    },
    creadoEn: {
      type: DataTypes.DATE,
      field: 'creado_en',
    },
  },
  {
    sequelize,
    tableName: 'perfiles',
    modelName: 'Perfil',
    timestamps: true,
    createdAt: 'creadoEn',
    updatedAt: false,
  },
);
