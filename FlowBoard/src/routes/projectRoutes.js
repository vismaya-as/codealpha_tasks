const express = require('express');
const projectController = require('../controllers/projectController');
const taskController = require('../controllers/taskController');
const { requireAuth } = require('../middlewares/auth');
const { requireProjectMember } = require('../middlewares/permissions');

const router = express.Router();

router.use(requireAuth);

router.get('/', projectController.listProjects);
router.get('/metrics', projectController.getDashboardMetrics);
router.post('/', projectController.createProject);

router.get('/:id', requireProjectMember(), projectController.getProject);
router.put('/:id', requireProjectMember(['owner', 'admin']), projectController.updateProject);
router.delete('/:id', requireProjectMember(['owner']), projectController.deleteProject);

// Project Members
router.get('/:id/members', requireProjectMember(), projectController.getMembers);
router.post('/:id/members', requireProjectMember(['owner', 'admin']), projectController.addMember);
router.patch('/:id/members/:userId', requireProjectMember(['owner']), projectController.updateMemberRole);
router.delete('/:id/members/:userId', requireProjectMember(['owner', 'admin']), projectController.removeMember);

// Project Tasks
router.get('/:id/tasks', requireProjectMember(), taskController.listTasks);
router.post('/:id/tasks', requireProjectMember(), taskController.createTask);

module.exports = router;
