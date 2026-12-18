const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const Constraint = sequelize.define('Constraint', {
  id: {
    type: DataTypes.INTEGER,
    primaryKey: true,
    autoIncrement: true
  },
  scenarioId: {
    type: DataTypes.INTEGER,
    allowNull: false
  },
  resourceName: {
    type: DataTypes.STRING,
    allowNull: false
  },
  // Array koefisien sesuai urutan products: [2, 1, ...]
  coefficients: {
    type: DataTypes.TEXT,
    allowNull: false,
    defaultValue: '[]',
    get() {
      const raw = this.getDataValue('coefficients');
      try {
        const parsed = JSON.parse(raw || '[]');
        return Array.isArray(parsed) ? parsed.map(Number) : [];
      } catch {
        return [];
      }
    },
    set(value) {
      this.setDataValue('coefficients', JSON.stringify(Array.isArray(value) ? value.map(Number) : []));
    }
  },
  rhsLimit: {
    type: DataTypes.FLOAT,
    allowNull: false
  },
  unit: {
    type: DataTypes.STRING,
    defaultValue: 'jam'
  }
}, {
  tableName: 'constraints',
  timestamps: true
});

module.exports = Constraint;