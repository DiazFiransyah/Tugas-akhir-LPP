const express = require('express');
const router = express.Router();
const productionController = require('../controllers/ProductionController');

router.get('/', (req, res) => productionController.index(req, res));
router.get('/about', (req, res) => productionController.about(req, res));
router.get('/scenarios/new', (req, res) => productionController.createForm(req, res));
router.post('/scenarios', (req, res) => productionController.store(req, res));
router.get('/scenarios/:id', (req, res) => productionController.showResult(req, res));
router.get('/scenarios/:id/edit', (req, res) => productionController.editForm(req, res));
router.post('/scenarios/:id/update', (req, res) => productionController.update(req, res));
router.post('/scenarios/:id/explain', (req, res) => productionController.explainWithAI(req, res));
router.post('/scenarios/:id/delete', (req, res) => productionController.destroy(req, res));
router.post('/logs/:id/delete', (req, res) => productionController.deleteLog(req, res));

module.exports = router;