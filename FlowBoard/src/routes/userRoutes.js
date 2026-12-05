const express = require('express');
const userController = require('../controllers/userController');
const { requireAuth } = require('../middlewares/auth');

const router = express.Router();

router.use(requireAuth);
router.get('/search', userController.searchUsers);
router.put('/profile', userController.updateProfile);

module.exports = router;
