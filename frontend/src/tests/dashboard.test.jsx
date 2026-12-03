import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import * as campaignsApi from '../api/campaignsApi.js';
import * as healthApi from '../api/healthApi.js';
import * as recipientsApi from '../api/recipientsApi.js';
import { ToastProvider } from '../contexts/ToastContext.jsx';
import { DashboardPage } from '../pages/DashboardPage.jsx';

vi.mock('react-chartjs-2', () => ({
  Doughnut: ({ data }) => (
    <div data-testid="dashboard-doughnut">{JSON.stringify(data.datasets[0].data)}</div>
  ),
  Bar: ({ data }) => <div data-testid="dashboard-bar">{data.labels.join('|')}</div>
}));

vi.mock('../api/campaignsApi.js', () => ({
  listCampaigns: vi.fn()
}));

vi.mock('../api/recipientsApi.js', () => ({
  listRecipients: vi.fn()
}));

vi.mock('../api/healthApi.js', () => ({
  getHealthReady: vi.fn()
}));

describe('DashboardPage – Số liệu thực tế & Biểu đồ', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('Hiển thị KPI thực tế từ API và render biểu đồ Chart.js', async () => {
    campaignsApi.listCampaigns.mockResolvedValue({
      items: [
        {
          id: 1,
          name: 'Chiến dịch Khai trương',
          subject: 'Chào mừng',
          status: 'COMPLETED',
          stats: {
            total_deliveries: 4,
            pending: 0,
            processing: 0,
            sent: 3,
            failed: 1,
            success_rate: 75
          },
          created_at: '2026-12-01T10:00:00Z'
        }
      ],
      pagination: { total: 1, page: 1, limit: 100, total_pages: 1 }
    });

    recipientsApi.listRecipients
      .mockResolvedValueOnce({ items: [], pagination: { total: 6 } })
      .mockResolvedValueOnce({ items: [], pagination: { total: 4 } })
      .mockResolvedValueOnce({ items: [], pagination: { total: 2 } });

    healthApi.getHealthReady.mockResolvedValue({
      status: 'ready',
      database: { connected: true, name: 'notification_system', version: '8.4.13' }
    });

    render(
      <MemoryRouter>
        <ToastProvider>
          <DashboardPage />
        </ToastProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText('Dashboard Tổng Quan')).toBeInTheDocument();
    expect(screen.getByText(/4 đủ điều kiện · 2 hủy ĐK/)).toBeInTheDocument();
    expect(screen.getByTestId('dashboard-doughnut')).toHaveTextContent('[3,0,0,1]');
    expect(screen.getByTestId('dashboard-bar')).toHaveTextContent('Chiến dịch Khai tr…');
  });
});
