import { loginAdmin } from '../services/auth.service.js';

export async function login(req, res, next) {
  try {
    const result = await loginAdmin(req.validated.body);
    res.status(200).json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
}

export async function getMe(req, res) {
  res.status(200).json({
    success: true,
    data: {
      admin: req.admin
    }
  });
}
