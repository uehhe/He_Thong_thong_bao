import axiosClient from './axiosClient.js';

export async function listRecipients({ page = 1, limit = 15, q = '', status = 'all' } = {}) {
  const params = { page, limit, status };
  if (q) params.q = q;
  const response = await axiosClient.get('/recipients', { params });
  return {
    items: response.data.data,
    pagination: response.data.pagination
  };
}

export async function createRecipient(payload) {
  const response = await axiosClient.post('/recipients', payload);
  return response.data.data;
}

export async function updateRecipient(id, payload) {
  const response = await axiosClient.put(`/recipients/${id}`, payload);
  return response.data.data;
}

export async function importRecipientsCsv(file) {
  const formData = new FormData();
  formData.append('file', file);
  const response = await axiosClient.post('/recipients/import', formData, {
    headers: { 'Content-Type': 'multipart/form-data' }
  });
  return response.data.data;
}
