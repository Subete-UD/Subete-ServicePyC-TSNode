import { DataTypes, type QueryInterface } from 'sequelize';

/**
 * 0002 — Tabla `calificaciones`, relacionada con `perfiles` por dos llaves
 * foráneas (quién califica y a quién). `reserva_id` NO es llave foránea:
 * la reserva pertenece al servicio de Reservas.
 */
export async function up({ context: qi }: { context: QueryInterface }): Promise<void> {
  await qi.sequelize.query(`
    CREATE SEQUENCE calificaciones_seq START 1;
    CREATE FUNCTION siguiente_id_calificacion() RETURNS text LANGUAGE sql AS $$
      SELECT 'cal-' || lpad(n::text, greatest(4, length(n::text)), '0')
        FROM nextval('calificaciones_seq') AS n
    $$;
  `);

  await qi.createTable('calificaciones', {
    id: { type: DataTypes.TEXT, primaryKey: true },
    reserva_id: { type: DataTypes.TEXT, allowNull: false },
    de_perfil_id: {
      type: DataTypes.TEXT,
      allowNull: false,
      references: { model: 'perfiles', key: 'id' },
    },
    para_perfil_id: {
      type: DataTypes.TEXT,
      allowNull: false,
      references: { model: 'perfiles', key: 'id' },
    },
    estrellas: { type: DataTypes.SMALLINT, allowNull: false },
    comentario: { type: DataTypes.TEXT, allowNull: true },
    creado_en: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });

  await qi.sequelize.query(`
    ALTER TABLE calificaciones
      ALTER COLUMN id SET DEFAULT siguiente_id_calificacion(),
      ALTER COLUMN creado_en SET DEFAULT now(),
      ADD CONSTRAINT calificaciones_estrellas_rango CHECK (estrellas BETWEEN 1 AND 5),
      ADD CONSTRAINT calificaciones_comentario_longitud
        CHECK (comentario IS NULL OR char_length(comentario) <= 500),
      -- Nadie se califica a sí mismo.
      ADD CONSTRAINT calificaciones_no_auto CHECK (de_perfil_id <> para_perfil_id),
      -- Una sola calificación por reserva y autor.
      ADD CONSTRAINT calificaciones_reserva_autor_unica UNIQUE (reserva_id, de_perfil_id);

    CREATE INDEX calificaciones_para_idx ON calificaciones (para_perfil_id, creado_en DESC);
    CREATE INDEX calificaciones_de_idx ON calificaciones (de_perfil_id);
  `);
}

export async function down({ context: qi }: { context: QueryInterface }): Promise<void> {
  await qi.dropTable('calificaciones');
  await qi.sequelize.query(`
    DROP FUNCTION IF EXISTS siguiente_id_calificacion();
    DROP SEQUENCE IF EXISTS calificaciones_seq;
  `);
}
