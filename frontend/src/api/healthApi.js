import axiosClient from './axiosClient.js';

export async function getHealthReady() {
  const response = await axiosClient.get('/health/ready');
  return response.data.data;
}
