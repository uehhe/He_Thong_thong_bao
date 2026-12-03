import axiosClient from './axiosClient.js';

export async function listCampaigns({ page = 1, limit = 15, q = '', status = '' } = {}) {
  const params = { page, limit };
  if (q) params.q = q;
  if (status) params.status = status;
  const response = await axiosClient.get('/campaigns', { params });
  return {
    items: response.data.data,
    pagination: response.data.pagination
  };
}

export async function getCampaignById(id) {
  const response = await axiosClient.get(`/campaigns/${id}`);
  return response.data.data;
}

export async function createCampaign(payload) {
  const response = await axiosClient.post('/campaigns', payload);
  return response.data.data;
}

export async function startCampaign(id) {
  const response = await axiosClient.post(`/campaigns/${id}/start`);
  return response.data.data;
}

export async function listCampaignDeliveries(
  campaignId,
  { page = 1, limit = 20, status = '', q = '' } = {}
) {
  const params = { page, limit };
  if (status) params.status = status;
  if (q) params.q = q;
  const response = await axiosClient.get(`/campaigns/${campaignId}/deliveries`, { params });
  return {
    items: response.data.data,
    pagination: response.data.pagination
  };
}

export async function retryFailedDeliveries(campaignId) {
  const response = await axiosClient.post(`/campaigns/${campaignId}/retry-failed`);
  return response.data.data;
}
