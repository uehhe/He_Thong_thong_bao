import { ArcElement, Chart as ChartJS, Legend, Tooltip } from 'chart.js';
import { Doughnut } from 'react-chartjs-2';
import { EmptyState } from '../common/StateFeedback.jsx';

ChartJS.register(ArcElement, Tooltip, Legend);

export function DeliveryBreakdownChart({ sent = 0, pending = 0, processing = 0, failed = 0 }) {
  const total = sent + pending + processing + failed;

  if (total === 0) {
    return (
      <EmptyState
        icon="bi-pie-chart"
        title="Chưa có dữ liệu Delivery"
        description="Tạo và khởi chạy chiến dịch để xem tỷ lệ phân bổ trạng thái gửi."
      />
    );
  }

  const data = {
    labels: ['Sent', 'Pending', 'Processing', 'Failed'],
    datasets: [
      {
        data: [sent, pending, processing, failed],
        backgroundColor: ['#198754', '#6c757d', '#0d6efd', '#dc3545'],
        borderColor: '#ffffff',
        borderWidth: 2
      }
    ]
  };

  const options = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        position: 'bottom'
      }
    }
  };

  return (
    <div className="chart-container">
      <Doughnut data={data} options={options} />
    </div>
  );
}
