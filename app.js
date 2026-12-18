require('dotenv').config();
const express = require('express');
const { DataTypes } = require('sequelize');
const path = require('path');
const expressLayouts = require('express-ejs-layouts');
const { sequelize, Scenario, Constraint } = require('./models');
const productionRoutes = require('./routes/productionRoutes');
const { SolverFactory, toSubscript } = require('./services/LinearProgrammingSolver');
const fileLogger = require('./services/FileLoggerService');

const app = express();
const PORT = process.env.PORT || 3000;

// Konfigurasi View Engine EJS & Template Inheritance (layout.ejs)
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(expressLayouts);
app.set('layout', 'layout');

// Middleware parsing body & static files
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Routing utama
app.use('/', productionRoutes);

// Seeder data awal otomatis jika database masih kosong
async function seedInitialData() {
  const count = await Scenario.count();
  if (count === 0) {
    const sampleProducts = [
      { name: 'Meja Kerja', profit: 75000 },
      { name: 'Kursi Ergonomis', profit: 60000 }
    ];

    const sampleConstraints = [
      { resourceName: 'Mesin Pemotong Kayu', coefficients: [2, 1], rhsLimit: 100, unit: 'jam' },
      { resourceName: 'Mesin Amplas & Finishing', coefficients: [1, 2], rhsLimit: 80, unit: 'jam' },
      { resourceName: 'Tenaga Kerja Perakitan', coefficients: [1, 1], rhsLimit: 60, unit: 'jam' }
    ];

    const solver = SolverFactory.create('LP', sampleProducts, sampleConstraints);
    const result = solver.solve();

    await Scenario.create({
      title: 'Optimasi Produksi Meja & Kursi Kayu',
      description: 'Perencanaan produksi mingguan bengkel furniture dengan 3 kendala kapasitas stasiun kerja.',
      products: sampleProducts,
      optimalValues: result.optimalValues,
      maxProfit: result.maxProfit,
      status: result.status,
      solverType: 'LP',
      constraints: sampleConstraints
    }, {
      include: [{ model: Constraint, as: 'constraints' }]
    });

    const mixLog = sampleProducts
      .map((_, i) => `X${toSubscript(i + 1)}=${result.optimalValues[i] ?? 0}`)
      .join(', ');

    await fileLogger.appendLog(
      'CREATE',
      'Optimasi Produksi Meja & Kursi Kayu',
      `Data awal otomatis -> ${mixLog}, Z=Rp ${result.maxProfit.toLocaleString('id-ID')}`
    );
  }
}

// Migrasi aman: menambah kolom baru pada tabel lama tanpa menghapus data
// (sync({ alter: true }) di SQLite bisa mengosongkan tabel, jadi tidak dipakai)
async function migrateScenarioColumns() {
  const queryInterface = sequelize.getQueryInterface();
  const existing = await queryInterface.describeTable('scenarios');
  const newColumns = {
    solverType: { type: DataTypes.STRING, defaultValue: 'LP' },
    aiExplanation: { type: DataTypes.TEXT, allowNull: true },
    aiSource: { type: DataTypes.STRING, allowNull: true }
  };
  for (const [name, definition] of Object.entries(newColumns)) {
    if (!existing[name]) {
      await queryInterface.addColumn('scenarios', name, definition);
    }
  }
}

// Sinkronisasi Database & Jalankan Server
sequelize.sync()
  .then(async () => {
    await migrateScenarioColumns();
    await seedInitialData();
    app.listen(PORT, () => {
      console.log(`Server berjalan di http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Gagal menghubungkan database:', err);
  });