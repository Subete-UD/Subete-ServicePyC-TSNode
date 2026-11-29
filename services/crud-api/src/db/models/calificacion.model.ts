import {
  DataTypes,
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
} from 'sequelize';
import { sequelize } from '../sequelize.js';

/**
 * Modelo Calificacion ↔ tabla `calificaciones`.
 * `reservaId` NO tiene llave foránea: la reserva vive en el servicio de
 * Reservas y ningún servicio lee la base de otro.
 */
export class Calificacion extends Model<
  InferAttributes<Calificacion>,
  InferCreationAttributes<Calificacion>
> {
  declare id: CreationOptional<string>;
  declare reservaId: string;
  declare dePerfilId: string;
  declare paraPerfilId: string;
  declare estrellas: number;
  declare comentario: string | null;
  declare creadoEn: CreationOptional<Date>;
}

Calificacion.init(
  {
    id: {
      type: DataTypes.TEXT,
      primaryKey: true,
      // Lo genera la base con siguiente_id_calificacion() (migración 0002): cal-0021…
      defaultValue: sequelize.fn('siguiente_id_calificacion'),
    },
    reservaId: { type: DataTypes.TEXT, allowNull: false },
    dePerfilId: { type: DataTypes.TEXT, allowNull: false },
    paraPerfilId: { type: DataTypes.TEXT, allowNull: false },
    estrellas: {
      type: DataTypes.SMALLINT,
      allowNull: false,
      validate: { min: 1, max: 5 },
    },
    comentario: {
      type: DataTypes.TEXT,
      allowNull: true,
      validate: { len: [0, 500] },
    },
    creadoEn: { type: DataTypes.DATE, field: 'creado_en' },
  },
  {
    sequelize,
    tableName: 'calificaciones',
    modelName: 'Calificacion',
    timestamps: true,
    createdAt: 'creadoEn',
    updatedAt: false,
  },
);
