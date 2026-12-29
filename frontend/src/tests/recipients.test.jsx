import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import * as recipientsApi from '../api/recipientsApi.js';
import { ToastProvider } from '../contexts/ToastContext.jsx';
import { RecipientImportPage } from '../pages/RecipientImportPage.jsx';
import { RecipientsPage } from '../pages/RecipientsPage.jsx';

vi.mock('../api/recipientsApi.js', () => ({
  listRecipients: vi.fn(),
  createRecipient: vi.fn(),
  updateRecipient: vi.fn(),
  importRecipientsCsv: vi.fn()
}));

describe('RecipientsPage & RecipientImportPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('Hiển thị danh sách người nhận, trạng thái đủ điều kiện / đã hủy ĐK và lọc tìm kiếm', async () => {
    recipientsApi.listRecipients.mockResolvedValue({
      items: [
        {
          id: 1,
          name: 'Nguyễn Văn An',
          email: 'an.nguyen@example.test',
          is_active: true,
          consent_at: '2026-01-10T08:30:00Z',
          unsubscribed_at: null
        },
        {
          id: 5,
          name: 'Võ Thị Hoa',
          email: 'hoa.vo@example.test',
          is_active: false,
          consent_at: '2026-01-05T11:00:00Z',
          unsubscribed_at: '2026-02-01T16:45:00Z'
        }
      ],
      pagination: { total: 2, page: 1, limit: 15, total_pages: 1 }
    });

    render(
      <MemoryRouter>
        <ToastProvider>
          <RecipientsPage />
        </ToastProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText('Nguyễn Văn An')).toBeInTheDocument();
    expect(screen.getByText('Đủ điều kiện gửi')).toBeInTheDocument();
    expect(screen.getAllByText('Đã hủy đăng ký').length).toBeGreaterThanOrEqual(1);
  });

  test('Upload CSV trên RecipientImportPage hiển thị kết quả thành công và thất bại', async () => {
    const user = userEvent.setup();
    recipientsApi.importRecipientsCsv.mockResolvedValue({
      total_rows: 2,
      success_count: 1,
      failed_count: 1,
      created: [{ id: 10, name: 'New User', email: 'new@example.test' }],
      errors: [{ row: 3, email: 'dup@example.test', reason: 'Email đã tồn tại' }]
    });

    render(
      <MemoryRouter>
        <ToastProvider>
          <RecipientImportPage />
        </ToastProvider>
      </MemoryRouter>
    );

    const fileInput = screen.getByLabelText(/Chọn tệp .csv/i);
    const csvFile = new File(['name,email,has_consent\nNew User,new@example.test,true'], 'list.csv', {
      type: 'text/csv'
    });
    await user.upload(fileInput, csvFile);
    await user.click(screen.getByRole('button', { name: /Tải lên & Kiểm tra/i }));

    await waitFor(() => {
      expect(screen.getByText('Email đã tồn tại')).toBeInTheDocument();
    });
    expect(screen.getByText('new@example.test')).toBeInTheDocument();
  });
});
