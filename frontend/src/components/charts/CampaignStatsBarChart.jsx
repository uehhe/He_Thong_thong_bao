import {
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Legend,
  LinearScale,
  Tooltip
} from 'chart.js';
import { Bar } from 'react-chartjs-2';
import { EmptyState } from '../common/StateFeedback.jsx';

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip, Legend);

export function CampaignStatsBarChart({ campaigns = [] }) {
  if (!campaigns || campaigns.length === 0) {
    return (
      <EmptyState
        icon="bi-bar-chart"
        title="Chưa có chiến dịch nào"
        description="Khi có chiến dịch, biểu đồ so sánh kết quả gửi sẽ hiển thị tại đây."
      />
    );
  }

  const recent = campaigns.slice(0, 6).reverse();
  const labels = recent.map((c) =>
    c.name.length > 18 ? `${c.name.slice(0, 18)}…` : c.name
  );

  const data = {
    labels,
    datasets: [
      {
        label: 'Sent',
        data: recent.map((c) => Number(c.stats?.sent || 0)),
        backgroundColor: '#198754'
      },
      {
        label: 'Pending',
        data: recent.map((c) => Number(c.stats?.pending || 0)),
        backgroundColor: '#6c757d'
      },
      {
        label: 'Processing',
        data: recent.map((c) => Number(c.stats?.processing || 0)),
        backgroundColor: '#0d6efd'
      },
      {
        label: 'Failed',
        data: recent.map((c) => Number(c.stats?.failed || 0)),
        backgroundColor: '#dc3545'
      }
    ]
  };

  const options = {
    responsive: true,
    maintainAspectRatio: false,
    scales: {
      x: { stacked: true },
      y: {
        stacked: true,
        beginAtZero: true,
        ticks: { precision: 0 }
      }
    },
    plugins: {
      legend: {
        position: 'bottom'
      }
    }
  };

  return (
    <div className="chart-container">
      <Bar data={data} options={options} />
    </div>
  );
}
