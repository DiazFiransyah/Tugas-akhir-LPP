const sequelize = require('../config/database');
const Scenario = require('./Scenario');
const Constraint = require('./Constraint');

// Relasi One-to-Many: 1 Skenario Produksi memiliki banyak Kendala Sumber Daya
Scenario.hasMany(Constraint, {
  as: 'constraints',
  foreignKey: 'scenarioId',
  onDelete: 'CASCADE'
});

Constraint.belongsTo(Scenario, {
  as: 'scenario',
  foreignKey: 'scenarioId'
});

module.exports = {
  sequelize,
  Scenario,
  Constraint
};