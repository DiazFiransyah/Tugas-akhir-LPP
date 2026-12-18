const { Scenario, Constraint } = require('../models');
const { SolverFactory, toSubscript } = require('../services/LinearProgrammingSolver');
const fileLogger = require('../services/FileLoggerService');
const aiService = require('../services/AIExplanationService');
const team = require('../config/team');

class ProductionController {
  // Parsing payload dinamis (productsJson & constraintsJson) dari form
  parsePayloadFromBody(body) {
    let rawProducts = [];
    let rawConstraints = [];

    try {
      rawProducts = JSON.parse(body.productsJson || '[]');
      rawConstraints = JSON.parse(body.constraintsJson || '[]');
    } catch {
      throw new Error('Format data variabel atau kendala tidak valid.');
    }

    const products = rawProducts
      .map((p, idx) => ({
        name: (p.name && String(p.name).trim()) || `Produk ${idx + 1}`,
        profit: parseFloat(p.profit) || 0
      }))
      .filter((p) => p.name !== '');

    if (products.length < 1) {
      throw new Error('Minimal harus terdapat 1 variabel keputusan.');
    }

    const constraints = rawConstraints
      .filter((c) => c.resourceName && String(c.resourceName).trim() !== '')
      .map((c) => {
        const coeffs = products.map((_, idx) => parseFloat((c.coefficients || [])[idx]) || 0);
        return {
          resourceName: String(c.resourceName).trim(),
          coefficients: coeffs,
          rhsLimit: parseFloat(c.rhsLimit) || 0,
          unit: (c.unit && String(c.unit).trim()) || 'jam'
        };
      });

    if (constraints.length < 1) {
      throw new Error('Minimal harus terdapat 1 kendala sumber daya.');
    }

    return { products, constraints };
  }

  formatSolutionLog(products, optimalValues) {
    return products
      .map((p, i) => `${p.name} (X${toSubscript(i + 1)})=${optimalValues[i] ?? 0} unit`)
      .join(', ');
  }

  // GET /
  async index(req, res) {
    try {
      const [scenarios, activityLogs] = await Promise.all([
        Scenario.findAll({
          include: [{ model: Constraint, as: 'constraints' }],
          order: [['updatedAt', 'DESC']]
        }),
        fileLogger.readLogs()
      ]);

      res.render('home', {
        title: 'Dashboard Perencanaan Produksi',
        scenarios,
        activityLogs,
        toSubscript
      });
    } catch (error) {
      res.status(500).send(`Terjadi kesalahan server: ${error.message}`);
    }
  }

  // GET /about -> Halaman Tim Pengembang
  about(req, res) {
    res.render('about', { title: 'Tentang Tim', team });
  }

  // GET /scenarios/new
  createForm(req, res) {
    res.render('form', {
      title: 'Buat Skenario Optimasi Baru',
      isEdit: false,
      scenario: {
        title: '',
        description: '',
        solverType: 'LP',
        products: [
          { name: 'Produk A', profit: 50000 },
          { name: 'Produk B', profit: 40000 }
        ],
        constraints: [
          { resourceName: 'Jam Mesin Produksi', coefficients: [2, 1], rhsLimit: 100, unit: 'jam' },
          { resourceName: 'Jam Tenaga Kerja', coefficients: [1, 2], rhsLimit: 80, unit: 'jam' }
        ]
      }
    });
  }

  // POST /scenarios
  async store(req, res) {
    try {
      const { title, description } = req.body;
      const solverType = req.body.solverType === 'INTEGER' ? 'INTEGER' : 'LP';
      const { products, constraints } = this.parsePayloadFromBody(req.body);

      const solver = SolverFactory.create(solverType, products, constraints);
      const solution = solver.solve();

      const newScenario = await Scenario.create({
        title,
        description,
        products,
        optimalValues: solution.optimalValues,
        maxProfit: solution.maxProfit,
        status: solution.status,
        solverType,
        constraints
      }, {
        include: [{ model: Constraint, as: 'constraints' }]
      });

      const mixLog = this.formatSolutionLog(products, solution.optimalValues);
      await fileLogger.appendLog(
        'CREATE',
        newScenario.title,
        `Status: ${solution.status} | ${mixLog}, Z=Rp ${solution.maxProfit.toLocaleString('id-ID')}`
      );

      res.redirect(`/scenarios/${newScenario.id}`);
    } catch (error) {
      res.status(400).send(`Gagal menyimpan skenario: ${error.message}`);
    }
  }

  // GET /scenarios/:id
  async showResult(req, res) {
    try {
      const scenario = await Scenario.findByPk(req.params.id, {
        include: [{ model: Constraint, as: 'constraints' }]
      });

      if (!scenario) {
        return res.status(404).send('Skenario produksi tidak ditemukan.');
      }

      const solver = SolverFactory.create(
        scenario.solverType,
        scenario.products,
        scenario.constraints
      );
      const solution = solver.solve();

      res.render('results', {
        title: `Hasil Optimasi - ${scenario.title}`,
        scenario,
        solution,
        toSubscript
      });
    } catch (error) {
      res.status(500).send(`Gagal memuat hasil: ${error.message}`);
    }
  }

  // POST /scenarios/:id/explain
  async explainWithAI(req, res) {
    try {
      const scenario = await Scenario.findByPk(req.params.id, {
        include: [{ model: Constraint, as: 'constraints' }]
      });
      if (!scenario) {
        return res.status(404).send('Skenario tidak ditemukan.');
      }

      const solution = SolverFactory.create(
        scenario.solverType,
        scenario.products,
        scenario.constraints
      ).solve();

      // Proses Async 3: panggil Gemini API
      const result = await aiService.explain(scenario, solution);

      // Proses Async 4: simpan penjelasan ke database Sequelize
      await scenario.update({
        aiExplanation: result.note ? `${result.text}\n\n(${result.note})` : result.text,
        aiSource: result.source
      });

      await fileLogger.appendLog(
        'AI',
        scenario.title,
        result.source === 'AI'
          ? `Penjelasan AI dibuat (model ${result.model})`
          : 'Penjelasan otomatis (fallback, tanpa AI)'
      );

      res.redirect(`/scenarios/${scenario.id}#ai`);
    } catch (error) {
      res.status(500).send(`Gagal membuat penjelasan AI: ${error.message}`);
    }
  }

  // GET /scenarios/:id/edit
  async editForm(req, res) {
    try {
      const scenario = await Scenario.findByPk(req.params.id, {
        include: [{ model: Constraint, as: 'constraints' }]
      });

      if (!scenario) {
        return res.status(404).send('Skenario tidak ditemukan.');
      }

      res.render('form', {
        title: `Edit Skenario - ${scenario.title}`,
        isEdit: true,
        scenario
      });
    } catch (error) {
      res.status(500).send(`Gagal membuka form edit: ${error.message}`);
    }
  }

  // POST /scenarios/:id/update
  async update(req, res) {
    try {
      const scenario = await Scenario.findByPk(req.params.id);
      if (!scenario) {
        return res.status(404).send('Skenario tidak ditemukan.');
      }

      const { title, description } = req.body;
      const solverType = req.body.solverType === 'INTEGER' ? 'INTEGER' : 'LP';
      const { products, constraints } = this.parsePayloadFromBody(req.body);

      const solver = SolverFactory.create(solverType, products, constraints);
      const solution = solver.solve();

      await scenario.update({
        title,
        description,
        products,
        optimalValues: solution.optimalValues,
        maxProfit: solution.maxProfit,
        status: solution.status,
        solverType,
        aiExplanation: null,
        aiSource: null
      });

      await Constraint.destroy({ where: { scenarioId: scenario.id } });
      await Constraint.bulkCreate(
        constraints.map((c) => ({ ...c, scenarioId: scenario.id }))
      );

      const mixLog = this.formatSolutionLog(products, solution.optimalValues);
      await fileLogger.appendLog(
        'UPDATE',
        scenario.title,
        `Hitung ulang -> Status: ${solution.status} | ${mixLog}, Z=Rp ${solution.maxProfit.toLocaleString('id-ID')}`
      );

      res.redirect(`/scenarios/${scenario.id}`);
    } catch (error) {
      res.status(400).send(`Gagal memperbarui skenario: ${error.message}`);
    }
  }

  // POST /scenarios/:id/delete
  async destroy(req, res) {
    try {
      const scenario = await Scenario.findByPk(req.params.id);
      if (scenario) {
        const deletedTitle = scenario.title;
        await scenario.destroy();
        await fileLogger.appendLog('DELETE', deletedTitle, 'Skenario produksi dihapus dari database.');
      }
      res.redirect('/');
    } catch (error) {
      res.status(500).send(`Gagal menghapus skenario: ${error.message}`);
    }
  }

  // POST /logs/:id/delete
  async deleteLog(req, res) {
    try {
      await fileLogger.deleteLog(req.params.id);
      res.redirect('/');
    } catch (error) {
      res.status(500).send(`Gagal menghapus log: ${error.message}`);
    }
  }
}

module.exports = new ProductionController();