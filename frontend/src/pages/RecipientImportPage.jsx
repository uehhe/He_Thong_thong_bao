import { useState } from 'react';
import { Link } from 'react-router-dom';
import { extractApiErrorMessage } from '../api/axiosClient.js';
import { importRecipientsCsv } from '../api/recipientsApi.js';
import { useToast } from '../contexts/ToastContext.jsx';

const MAX_CSV_SIZE_BYTES = 2 * 1024 * 1024;

export function RecipientImportPage() {
  const { showToast } = useToast();

  const [selectedFile, setSelectedFile] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const [result, setResult] = useState(null);

  function handleFileChange(e) {
    setErrorMsg('');
    setResult(null);
    const file = e.target.files?.[0] || null;
    if (!file) {
      setSelectedFile(null);
      return;
    }

    if (!file.name.toLowerCase().endsWith('.csv')) {
      setErrorMsg('Chỉ chấp nhận tệp có phần mở rộng .csv');
      setSelectedFile(null);
      return;
    }

    if (file.size > MAX_CSV_SIZE_BYTES) {
      setErrorMsg('Kích thước tệp CSV vượt quá giới hạn 2MB');
      setSelectedFile(null);
      return;
    }

    setSelectedFile(file);
  }

  function handleDownloadTemplate() {
    const csvContent = [
      'name,email,has_consent',
      'Nguyễn Minh Tuấn,tuan.nguyen@example.test,true',
      'Lê Thu Hà,ha.le@example.test,true'
    ].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'recipients_template.csv');
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setErrorMsg('');

    if (!selectedFile) {
      setErrorMsg('Vui lòng chọn tệp CSV trước khi tải lên');
      return;
    }

    setIsUploading(true);
    try {
      const data = await importRecipientsCsv(selectedFile);
      setResult(data);
      showToast(
        `Đã xử lý ${data.total_rows} dòng: thành công ${data.success_count}, thất bại ${data.failed_count}`,
        data.failed_count > 0 ? 'warning' : 'success'
      );
    } catch (error) {
      setErrorMsg(extractApiErrorMessage(error, 'Lỗi nhập danh sách CSV'));
    } finally {
      setIsUploading(false);
    }
  }

  return (
    <div>
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-4">
        <div>
          <h4 className="fw-bold mb-1">Nhập danh sách người nhận từ CSV</h4>
          <p className="text-muted small mb-0">
            Kiểm tra hợp lệ từng dòng, chống trùng lặp email và tôn trọng trạng thái consent
          </p>
        </div>
        <Link to="/recipients" className="btn btn-outline-secondary">
          <i className="bi bi-arrow-left me-1" />
          Quay lại danh sách
        </Link>
      </div>

      <div className="row g-4">
        <div className="col-12 col-lg-5">
          <div className="card border-0 shadow-sm h-100">
            <div className="card-body">
              <h6 className="fw-semibold mb-3">Tải lên tệp CSV</h6>

              {errorMsg && (
                <div className="alert alert-danger py-2 small" role="alert">
                  {errorMsg}
                </div>
              )}

              <form onSubmit={handleSubmit}>
                <div className="mb-3">
                  <label htmlFor="csv-file-input" className="form-label fw-medium">
                    Chọn tệp .csv (tối đa 2MB)
                  </label>
                  <input
                    id="csv-file-input"
                    type="file"
                    accept=".csv,text/csv"
                    className="form-control"
                    onChange={handleFileChange}
                  />
                  {selectedFile && (
                    <small className="text-muted d-block mt-1">
                      Đã chọn: <strong>{selectedFile.name}</strong> (
                      {(selectedFile.size / 1024).toFixed(1)} KB)
                    </small>
                  )}
                </div>

                <div className="d-flex flex-wrap gap-2">
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={isUploading || !selectedFile}
                  >
                    {isUploading ? (
                      <>
                        <span className="spinner-border spinner-border-sm me-2" aria-hidden="true" />
                        Đang nhập dữ liệu...
                      </>
                    ) : (
                      <>
                        <i className="bi bi-cloud-upload me-2" />
                        Tải lên & Kiểm tra
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline-secondary"
                    onClick={handleDownloadTemplate}
                  >
                    <i className="bi bi-download me-1" />
                    Tải file mẫu
                  </button>
                </div>
              </form>

              <hr className="my-4" />
              <h6 className="fw-semibold small text-uppercase text-muted">Định dạng cột CSV</h6>
              <ul className="small text-muted mb-0 ps-3">
                <li>
                  <code>name</code>: Họ và tên người nhận (bắt buộc, tối đa 150 ký tự).
                </li>
                <li>
                  <code>email</code>: Email duy nhất hợp lệ (bắt buộc).
                </li>
                <li>
                  <code>has_consent</code> (<code>true</code>/<code>1</code>) hoặc{' '}
                  <code>consent_at</code> (ISO datetime): Xác nhận đồng ý nhận thông báo. Hệ thống
                  không tự suy đoán consent nếu bỏ trống.
                </li>
              </ul>
            </div>
          </div>
        </div>

        <div className="col-12 col-lg-7">
          <div className="card border-0 shadow-sm h-100">
            <div className="card-body">
              <h6 className="fw-semibold mb-3">Kết quả xử lý CSV</h6>

              {!result ? (
                <div className="text-center py-5 text-muted">
                  <i className="bi bi-file-earmark-text display-5 d-block mb-2" />
                  <p className="mb-0 small">
                    Chưa có kết quả nhập dữ liệu. Hãy chọn tệp CSV và bấm &quot;Tải lên &amp; Kiểm
                    tra&quot;.
                  </p>
                </div>
              ) : (
                <>
                  <div className="row g-2 mb-4">
                    <div className="col-4">
                      <div className="p-3 rounded bg-light border text-center">
                        <div className="small text-muted">Tổng số dòng</div>
                        <div className="fs-4 fw-bold">{result.total_rows}</div>
                      </div>
                    </div>
                    <div className="col-4">
                      <div className="p-3 rounded bg-success-subtle border border-success-subtle text-center">
                        <div className="small text-success-emphasis">Thành công</div>
                        <div className="fs-4 fw-bold text-success">{result.success_count}</div>
                      </div>
                    </div>
                    <div className="col-4">
                      <div className="p-3 rounded bg-danger-subtle border border-danger-subtle text-center">
                        <div className="small text-danger-emphasis">Thất bại</div>
                        <div className="fs-4 fw-bold text-danger">{result.failed_count}</div>
                      </div>
                    </div>
                  </div>

                  {result.errors?.length > 0 && (
                    <div className="mb-3">
                      <h6 className="fw-semibold text-danger small mb-2">
                        Chi tiết các dòng lỗi ({result.errors.length})
                      </h6>
                      <div className="table-responsive" style={{ maxHeight: '260px' }}>
                        <table className="table table-sm table-bordered mb-0">
                          <thead className="table-light">
                            <tr>
                              <th>Dòng</th>
                              <th>Email</th>
                              <th>Lý do lỗi</th>
                            </tr>
                          </thead>
                          <tbody>
                            {result.errors.map((err, idx) => (
                              <tr key={`${err.row}-${idx}`}>
                                <td>#{err.row}</td>
                                <td>
                                  <code>{err.email || '—'}</code>
                                </td>
                                <td className="text-danger small">{err.reason}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {result.created?.length > 0 && (
                    <div>
                      <h6 className="fw-semibold text-success small mb-2">
                        Đã thêm mới ({result.created.length})
                      </h6>
                      <div className="table-responsive" style={{ maxHeight: '220px' }}>
                        <table className="table table-sm table-hover mb-0">
                          <thead className="table-light">
                            <tr>
                              <th>ID</th>
                              <th>Họ tên</th>
                              <th>Email</th>
                            </tr>
                          </thead>
                          <tbody>
                            {result.created.map((item) => (
                              <tr key={item.id}>
                                <td>#{item.id}</td>
                                <td>{item.name}</td>
                                <td>
                                  <code>{item.email}</code>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
