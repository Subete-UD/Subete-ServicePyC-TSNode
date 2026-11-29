import { DataTypes, type QueryInterface } from 'sequelize';

/**
 * 0001 — Tabla `perfiles`.
 * Las reglas de integridad viven en la base (no solo en el código): así dos
 * peticiones simultáneas nunca rompen la unicidad del correo y el servicio
 * traduce el error de Postgres a 409.
 */
export async function up({ context: qi }: { context: QueryInterface }): Promise<void> {
  // Ids legibles: usr-01 … usr-99, usr-100… (lpad sin truncar).
  await qi.sequelize.query(`
    CREATE SEQUENCE perfiles_seq START 1;
    CREATE FUNCTION siguiente_id_perfil() RETURNS text LANGUAGE sql AS $$
      SELECT 'usr-' || lpad(n::text, greatest(2, length(n::text)), '0')
        FROM nextval('perfiles_seq') AS n
    $$;
  `);

  await qi.createTable('perfiles', {
    id: { type: DataTypes.TEXT, primaryKey: true },
    nombre: { type: DataTypes.TEXT, allowNull: false },
    correo: { type: DataTypes.TEXT, allowNull: false },
    rol: { type: DataTypes.TEXT, allowNull: false },
    activo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    creado_en: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  });

  await qi.sequelize.query(`
    ALTER TABLE perfiles
      ALTER COLUMN id SET DEFAULT siguiente_id_perfil(),
      ALTER COLUMN creado_en SET DEFAULT now(),
      ADD CONSTRAINT perfiles_nombre_longitud CHECK (char_length(nombre) BETWEEN 2 AND 80),
      ADD CONSTRAINT perfiles_rol_valido CHECK (rol IN ('pasajero', 'conductor', 'ambos'));

    -- Correo único sin distinguir mayúsculas: A@x.com y a@x.com son el mismo.
    CREATE UNIQUE INDEX perfiles_correo_unico ON perfiles (lower(correo));
    CREATE INDEX perfiles_rol_idx ON perfiles (rol) WHERE activo;
  `);
}

export async function down({ context: qi }: { context: QueryInterface }): Promise<void> {
  await qi.dropTable('perfiles');
  await qi.sequelize.query(`
    DROP FUNCTION IF EXISTS siguiente_id_perfil();
    DROP SEQUENCE IF EXISTS perfiles_seq;
  `);
}
