const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const Scenario = sequelize.define('Scenario', {
  id: {
    type: DataTypes.INTEGER,
    primaryKey: true,
    autoIncrement: true
  },
  title: {
    type: DataTypes.STRING,
    allowNull: false
  },
  description: {
    type: DataTypes.TEXT,
    allowNull: true
  },
  // Array objek: [{ name: 'Meja Kerja', profit: 75000 }, ...]
  products: {
    type: DataTypes.TEXT,
    allowNull: false,
    defaultValue: '[]',
    get() {
      const raw = this.getDataValue('products');
      try {
        const parsed = JSON.parse(raw || '[]');
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    },
    set(value) {
      this.setDataValue('products', JSON.stringify(Array.isArray(value) ? value : []));
    }
  },
  // Array nilai optimal sesuai urutan products: [40, 20, ...]
  optimalValues: {
    type: DataTypes.TEXT,
    allowNull: false,
    defaultValue: '[]',
    get() {
      const raw = this.getDataValue('optimalValues');
      try {
        const parsed = JSON.parse(raw || '[]');
        return Array.isArray(parsed) ? parsed.map(Number) : [];
      } catch {
        return [];
      }
    },
    set(value) {
      this.setDataValue('optimalValues', JSON.stringify(Array.isArray(value) ? value.map(Number) : []));
    }
  },
  maxProfit: {
    type: DataTypes.FLOAT,
    defaultValue: 0
  },
  status: {
    type: DataTypes.STRING,
    defaultValue: 'Optimal'
  },
  solverType: {
    type: DataTypes.STRING,
    defaultValue: 'LP'
  },
  aiExplanation: {
    type: DataTypes.TEXT,
    allowNull: true
  },
  aiSource: {
    type: DataTypes.STRING,
    allowNull: true
  }
}, {
  tableName: 'scenarios',
  timestamps: true
});

module.exports = Scenario;