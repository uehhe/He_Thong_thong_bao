import axiosClient from './axiosClient.js';

export async function login(credentials) {
  const response = await axiosClient.post('/auth/login', credentials);
  return response.data.data;
}

export async function getMe() {
  const response = await axiosClient.get('/auth/me');
  return response.data.data.admin;
}
