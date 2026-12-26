import styles from "./DataSkeleton.module.css";

function Status({ label }) {
  return <span className={styles.srOnly} role="status">{label}</span>;
}

export function TableSkeleton({ label, actions }) {
  return [0, 1, 2, 3, 4].map(row => (
    <tr key={row} className={styles.tableRow}>
      {[0, 1, 2, 3].map(column => (
        <td key={column}>
          {row === 0 && column === 0 && <Status label={label} />}
          <span aria-hidden="true" className={styles.line} data-skeleton="" />
        </td>
      ))}
      {actions && <td><span aria-hidden="true" className={styles.action} data-skeleton="" /></td>}
    </tr>
  ));
}

export function ChartSkeleton({ label }) {
  return (
    <div className={styles.chart}>
      {label && <Status label={label} />}
      <div className={styles.plot} aria-hidden="true" data-skeleton="">
        {[36, 58, 44, 72, 55, 80, 62, 48, 70, 88, 60, 76].map((height, index) => (
          <span key={index} style={{ height: height + "%" }} />
        ))}
      </div>
    </div>
  );
}

export default function DataSkeleton({ label = "Loading records…" }) {
  return (
    <div className={styles.loading}>
      <Status label={label} />
      <div aria-hidden="true">
        <div className={styles.cards}>
          {[0, 1, 2].map(item => (
            <div className={styles.card} key={item} data-skeleton="">
              <span className={styles.line} />
              <span className={styles.value} />
              <span className={styles.line} />
            </div>
          ))}
        </div>
        <div className={styles.rows} data-skeleton="">
          {[0, 1, 2, 3, 4].map(row => (
            <div className={styles.row} key={row}>
              {[0, 1, 2].map(cell => <span className={styles.line} key={cell} />)}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
