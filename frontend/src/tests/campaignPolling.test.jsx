import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import * as campaignsApi from '../api/campaignsApi.js';
import { ToastProvider } from '../contexts/ToastContext.jsx';
import { CampaignDetailPage } from '../pages/CampaignDetailPage.jsx';

vi.mock('react-chartjs-2', () => ({
  Doughnut: ({ data }) => (
    <div data-testid="mock-doughnut">{JSON.stringify(data.datasets[0].data)}</div>
  ),
  Bar: ({ data }) => <div data-testid="mock-bar">{data.labels.join(',')}</div>
}));

vi.mock('../api/campaignsApi.js', () => ({
  getCampaignById: vi.fn(),
  listCampaignDeliveries: vi.fn(),
  startCampaign: vi.fn(),
  retryFailedDeliveries: vi.fn(),
  listCampaigns: vi.fn(),
  createCampaign: vi.fn()
}));

describe('CampaignDetailPage – Polling, Delivery Detail Modal & Retry', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test('Tự động polling khi QUEUED/PROCESSING và dừng khi chuyển sang COMPLETED', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });

    campaignsApi.getCampaignById
      .mockResolvedValueOnce({
        id: 10,
        name: 'Chiến dịch A',
        subject: 'Subj',
        content: 'Nội dung test',
        status: 'QUEUED',
        creator: { id: 1, name: 'Admin', email: 'admin@example.test' },
        stats: { total_deliveries: 1, pending: 1, processing: 0, sent: 0, failed: 0, success_rate: 0 },
        created_at: '2026-12-01T10:00:00Z',
        started_at: '2026-12-01T10:01:00Z',
        finished_at: null
      })
      .mockResolvedValueOnce({
        id: 10,
        name: 'Chiến dịch A',
        subject: 'Subj',
        content: 'Nội dung test',
        status: 'COMPLETED',
        creator: { id: 1, name: 'Admin', email: 'admin@example.test' },
        stats: { total_deliveries: 1, pending: 0, processing: 0, sent: 1, failed: 0, success_rate: 100 },
        created_at: '2026-12-01T10:00:00Z',
        started_at: '2026-12-01T10:01:00Z',
        finished_at: '2026-12-01T10:01:10Z'
      });

    campaignsApi.listCampaignDeliveries.mockResolvedValue({
      items: [
        {
          id: 125,
          campaign_id: 10,
          recipient_id: 1,
          recipient_name: 'Nguyễn Văn An',
          recipient_email: 'an.nguyen@example.test',
          status: 'SENT',
          attempt_count: 1,
          retry_count: 0,
          max_retries: 3,
          error_message: null,
          available_at: '2026-12-01T10:01:00Z',
          sent_at: '2026-12-01T10:01:05Z',
          created_at: '2026-12-01T10:00:00Z',
          updated_at: '2026-12-01T10:01:05Z'
        }
      ],
      pagination: { total: 1, page: 1, limit: 20, total_pages: 1 }
    });

    render(
      <MemoryRouter initialEntries={['/campaigns/10']}>
        <ToastProvider>
          <Routes>
            <Route path="/campaigns/:id" element={<CampaignDetailPage />} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText('Chiến dịch A')).toBeInTheDocument();
    expect(screen.getByText(/Đang theo dõi tiến độ/i)).toBeInTheDocument();
    expect(campaignsApi.getCampaignById).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3100);
    });

    await waitFor(() => {
      expect(campaignsApi.getCampaignById).toHaveBeenCalledTimes(2);
    });
    expect(screen.queryByText(/Đang theo dõi tiến độ/i)).not.toBeInTheDocument();

    // Không tiếp tục polling sau khi đã COMPLETED
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6200);
    });
    expect(campaignsApi.getCampaignById).toHaveBeenCalledTimes(2);
  });

  test('Mở Modal Chi tiết Delivery đầy đủ các trường và gọi Retry Failed', async () => {
    const user = userEvent.setup();

    campaignsApi.getCampaignById.mockResolvedValue({
      id: 11,
      name: 'Chiến dịch Lỗi',
      subject: 'Subj Err',
      content: 'Body',
      status: 'COMPLETED_WITH_ERRORS',
      creator: { id: 1, name: 'Admin', email: 'admin@example.test' },
      stats: { total_deliveries: 1, pending: 0, processing: 0, sent: 0, failed: 1, success_rate: 0 },
      created_at: '2026-12-01T10:00:00Z',
      started_at: '2026-12-01T10:01:00Z',
      finished_at: '2026-12-01T10:02:00Z'
    });

    campaignsApi.listCampaignDeliveries.mockResolvedValue({
      items: [
        {
          id: 200,
          campaign_id: 11,
          recipient_id: 2,
          recipient_name: 'Trần Thị Bình',
          recipient_email: 'binh.tran@example.test',
          status: 'FAILED',
          attempt_count: 4,
          retry_count: 3,
          max_retries: 3,
          error_message: 'SMTP connection refused',
          available_at: '2026-12-01T10:01:00Z',
          sent_at: null,
          created_at: '2026-12-01T10:00:00Z',
          updated_at: '2026-12-01T10:02:00Z'
        }
      ],
      pagination: { total: 1, page: 1, limit: 20, total_pages: 1 }
    });

    campaignsApi.retryFailedDeliveries.mockResolvedValue({
      campaign_id: 11,
      campaign_status: 'QUEUED',
      retried_count: 1,
      outbox_events_created: 1
    });

    render(
      <MemoryRouter initialEntries={['/campaigns/11']}>
        <ToastProvider>
          <Routes>
            <Route path="/campaigns/:id" element={<CampaignDetailPage />} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText('Trần Thị Bình')).toBeInTheDocument();

    // Mở Modal Chi tiết Delivery #200
    await user.click(screen.getByRole('button', { name: /Xem/i }));
    expect(screen.getByText('Chi tiết Delivery #200')).toBeInTheDocument();
    expect(screen.getByText('attempt_count', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('retry_count', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('max_retries', { exact: false })).toBeInTheDocument();
    expect(screen.getAllByText('SMTP connection refused').length).toBeGreaterThanOrEqual(1);

    await user.click(screen.getAllByRole('button', { name: 'Đóng' })[1]);

    // Bấm Retry Failed -> xác nhận Modal
    await user.click(screen.getByRole('button', { name: /Chạy lại Job thất bại/i }));
    await user.click(screen.getByRole('button', { name: 'Chạy lại ngay' }));

    await waitFor(() => {
      expect(campaignsApi.retryFailedDeliveries).toHaveBeenCalledWith('11');
    });
  });
});
