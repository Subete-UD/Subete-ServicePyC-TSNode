import { Calificacion } from './calificacion.model.js';
import { Perfil } from './perfil.model.js';

/**
 * Relaciones entre los modelos:
 *   - Un Perfil hace muchas calificaciones   (calificaciones.de_perfil_id)
 *   - Un Perfil recibe muchas calificaciones (calificaciones.para_perfil_id)
 */
Perfil.hasMany(Calificacion, { as: 'calificacionesHechas', foreignKey: 'dePerfilId' });
Perfil.hasMany(Calificacion, { as: 'calificacionesRecibidas', foreignKey: 'paraPerfilId' });
Calificacion.belongsTo(Perfil, { as: 'autor', foreignKey: 'dePerfilId' });
Calificacion.belongsTo(Perfil, { as: 'calificado', foreignKey: 'paraPerfilId' });

export { Calificacion, Perfil };
export { sequelize } from '../sequelize.js';
