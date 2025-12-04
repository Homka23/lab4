import React, { useState, useEffect } from 'react';
import { Button, View, Text, ScrollView, Alert, StyleSheet, TouchableOpacity, Dimensions, TextInput, Modal, Switch } from 'react-native';
import { SQLiteProvider, useSQLiteContext } from 'expo-sqlite';
import { LineChart } from 'react-native-chart-kit';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';

const tires = ['Front Left', 'Front Right', 'Rear Left', 'Rear Right'];

// Константи для часових діапазонів
const TIME_RANGES = {
  HOUR: 'hour',
  DAY: 'day',
  WEEK: 'week'
};

// Константи для критичних значень тиску
const PRESSURE_THRESHOLDS = {
  MIN_SAFE: 2.0,
  MAX_SAFE: 2.2,
  MIN_CRITICAL: 1.8,
  MAX_CRITICAL: 2.4,
  WARNING_HIGH: 2.3 // Додано поріг для попередження високого тиску

};

const TireSimulator = () => {
  const db = useSQLiteContext();
  const [running, setRunning] = useState(false);
  const [records, setRecords] = useState([]);
  const [dbInfo, setDbInfo] = useState('');
  const [currentScreen, setCurrentScreen] = useState('monitor'); // monitor, chart, statistics
  const [timeRange, setTimeRange] = useState(TIME_RANGES.HOUR);
  const [chartData, setChartData] = useState(null);
  const [statistics, setStatistics] = useState(null);
  const [recordingInterval, setRecordingInterval] = useState(3000); // Інтервал запису в мс
  const [showIntervalModal, setShowIntervalModal] = useState(false);
  const [intervalInput, setIntervalInput] = useState('3');
  const [alertsEnabled, setAlertsEnabled] = useState(true);
  const [alertsHistory, setAlertsHistory] = useState([]);
  const [criticalAlerts, setCriticalAlerts] = useState([]);

  // Функція для отримання інформації про БД
  const getDatabaseInfo = async () => {
    try {
      const tableInfo = await db.getAllAsync(
        "SELECT name FROM sqlite_master WHERE type='table'"
      );

      const recordCount = await db.getFirstAsync(
        "SELECT COUNT(*) as count FROM pressure_data"
      );

      const latestRecord = await db.getFirstAsync(
        "SELECT timestamp FROM pressure_data ORDER BY id DESC LIMIT 1"
      );

      const info = `
Tables: ${tableInfo.map(t => t.name).join(', ')}
Total records: ${recordCount?.count || 0}
Latest: ${latestRecord?.timestamp ? new Date(latestRecord.timestamp).toLocaleTimeString() : 'N/A'}
      `.trim();

      setDbInfo(info);
      return info;

    } catch (error) {
      console.log('DB Info error:', error);
      setDbInfo('Error getting DB info');
      return 'Error';
    }
  };

  // Функція для перевірки критичних значень
  const checkPressureThresholds = (tire, value, timestamp) => {
    if (!alertsEnabled) return;

    let alertMessage = '';
    let severity = 'warning';
    let isCritical = false;

    if (value < PRESSURE_THRESHOLDS.MIN_CRITICAL) {
      alertMessage = `🚨 CRITICAL: ${tire} pressure too low! (${value} bar)`;
      severity = 'critical';
      isCritical = true;
    } else if (value > PRESSURE_THRESHOLDS.MAX_CRITICAL) {
      alertMessage = `🚨 CRITICAL: ${tire} pressure too high! (${value} bar)`;
      severity = 'critical';
      isCritical = true;
    } else if (value < PRESSURE_THRESHOLDS.MIN_SAFE) {
      alertMessage = `⚠️ WARNING: ${tire} pressure low (${value} bar)`;
    } else if (value > PRESSURE_THRESHOLDS.MAX_SAFE) {
      alertMessage = `⚠️ WARNING: ${tire} pressure high (${value} bar)`;
    }

    if (alertMessage) {
      const alert = {
        id: Date.now().toString(),
        message: alertMessage,
        tire: tire,
        value: value,
        timestamp: timestamp,
        severity: severity
      };

      // Додаємо сповіщення в історію
      setAlertsHistory(prev => [alert, ...prev.slice(0, 49)]);

      // Для критичних значень - збираємо інформацію
      if (isCritical) {
        setCriticalAlerts(prev => {
          const newAlerts = [...prev.filter(a => a.tire !== tire), alert];
          return newAlerts;
        });
      }

      console.log(`PRESSURE ALERT: ${alertMessage}`);
    }
  };

  // Ефект для показу агрегованого сповіщення про критичні значення
  useEffect(() => {
    if (criticalAlerts.length > 0) {
      // Затримка для того, щоб зібрати всі критичні сповіщення за один цикл
      const timer = setTimeout(() => {
        if (criticalAlerts.length > 0) {
          const criticalTires = criticalAlerts.map(alert => alert.tire);
          const uniqueTires = [...new Set(criticalTires)];

          if (uniqueTires.length > 0) {
            const alertMessage = `Critical pressure detected in: ${uniqueTires.join(', ')}\n\nPlease check all tires immediately!`;

            Alert.alert(
              '🚨 CRITICAL TIRE PRESSURE ALERT',
              alertMessage,
              [
                {
                  text: 'OK',
                  style: 'destructive',
                  onPress: () => {
                    // Очищаємо критичні сповіщення після підтвердження
                    setCriticalAlerts([]);
                  }
                }
              ]
            );
          }
        }
      }, 500);

      return () => clearTimeout(timer);
    }
  }, [criticalAlerts]);

  // Отримати дані для графіка на основі часового діапазону
  const getChartData = async (range = timeRange) => {
    try {
      let whereClause = '';
      const now = new Date();

      switch (range) {
        case TIME_RANGES.HOUR:
          const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000).toISOString();
          whereClause = `WHERE timestamp >= '${oneHourAgo}'`;
          break;
        case TIME_RANGES.DAY:
          const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
          whereClause = `WHERE timestamp >= '${oneDayAgo}'`;
          break;
        case TIME_RANGES.WEEK:
          const oneWeekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
          whereClause = `WHERE timestamp >= '${oneWeekAgo}'`;
          break;
      }

      const data = await db.getAllAsync(`
        SELECT * FROM pressure_data
        ${whereClause}
        ORDER BY timestamp ASC
      `);

      // Групуємо дані по шинах
      const tireData = {};
      tires.forEach(tire => {
        tireData[tire] = data.filter(record => record.tire === tire);
      });

      // Створюємо дані для графіка
      const labels = [];
      const datasets = [];

      tires.forEach((tire, index) => {
        const tireRecords = tireData[tire];
        if (tireRecords.length > 0) {
          const data = tireRecords.map(record => record.value);
          const color = `rgba(${index * 60}, ${255 - index * 60}, ${100 + index * 40}, 1)`;

          datasets.push({
            data: data,
            color: () => color,
            strokeWidth: 2,
          });

          // Заповнюємо мітки часу
          if (labels.length === 0) {
            labels.push(...tireRecords.map(record =>
              new Date(record.timestamp).toLocaleTimeString().slice(0, 5)
            ));
          }
        }
      });

      setChartData({
        labels: labels.length > 10 ? labels.filter((_, i) => i % Math.ceil(labels.length / 10) === 0) : labels,
        datasets: datasets,
        legend: tires
      });

    } catch (error) {
      console.log('Chart data error:', error);
    }
  };

  // Отримати статистику
  const getStatistics = async () => {
    try {
      const stats = await db.getAllAsync(`
        SELECT
          tire,
          COUNT(*) as count,
          MIN(value) as min,
          MAX(value) as max,
          AVG(value) as avg
        FROM pressure_data
        GROUP BY tire
      `);

      const overallStats = await db.getFirstAsync(`
        SELECT
          COUNT(*) as total_count,
          MIN(value) as overall_min,
          MAX(value) as overall_max,
          AVG(value) as overall_avg
        FROM pressure_data
      `);

      // Статистика сповіщень
      const alertStats = await db.getAllAsync(`
        SELECT
          COUNT(*) as total_alerts,
          SUM(CASE WHEN value < ${PRESSURE_THRESHOLDS.MIN_SAFE} THEN 1 ELSE 0 END) as low_alerts,
          SUM(CASE WHEN value > ${PRESSURE_THRESHOLDS.MAX_SAFE} THEN 1 ELSE 0 END) as high_alerts
        FROM pressure_data
        WHERE value < ${PRESSURE_THRESHOLDS.MIN_SAFE} OR value > ${PRESSURE_THRESHOLDS.MAX_SAFE}
      `);

      setStatistics({
        tireStats: stats,
        overall: overallStats,
        alerts: alertStats[0] || { total_alerts: 0, low_alerts: 0, high_alerts: 0 }
      });
    } catch (error) {
      console.log('Statistics error:', error);
    }
  };

  // Вставити дані тиску
  const insertPressure = async (tire, value, timestamp) => {
    try {
      await db.runAsync(
        `INSERT INTO pressure_data (tire, value, timestamp) VALUES (?, ?, ?)`,
        [tire, value, timestamp]
      );

      // Перевіряємо критичні значення
      checkPressureThresholds(tire, value, timestamp);
    } catch (error) {
      console.log('Insert error:', error);
    }
  };

  // Отримати дані тиску
  const fetchPressure = async () => {
    try {
      const result = await db.getAllAsync(
        `SELECT * FROM pressure_data ORDER BY id DESC LIMIT 20`
      );
      setRecords(result);
    } catch (error) {
      console.log('Fetch error:', error);
    }
  };

  // Очистити всі дані
  const clearAllData = async () => {
    try {
      await db.runAsync(`DELETE FROM pressure_data`);
      await fetchPressure();
      await getDatabaseInfo();
      setChartData(null);
      setStatistics(null);
      setAlertsHistory([]);
      setCriticalAlerts([]);
      Alert.alert('Success', 'All data cleared');
    } catch (error) {
      console.log('Clear error:', error);
      Alert.alert('Error', 'Failed to clear data');
    }
  };

  // Експортувати дані у CSV файл
  const exportDataAsCSV = async () => {
    try {
      const allData = await db.getAllAsync(
        "SELECT * FROM pressure_data ORDER BY timestamp DESC LIMIT 100"
      );

      if (allData.length === 0) {
        Alert.alert('No Data', 'There is no data to export');
        return;
      }

      // Створюємо CSV вміст
      let csvContent = 'Timestamp,Tire,Pressure (bar)\n';
      allData.forEach(record => {
        const timestamp = new Date(record.timestamp).toLocaleString();
        const escapedTire = record.tire.replace(/"/g, '""');
        csvContent += `"${timestamp}","${escapedTire}",${record.value}\n`;
      });

      // Для Android/iOS використовуємо Sharing
      if (await Sharing.isAvailableAsync()) {
        const fileUri = FileSystem.cacheDirectory + `tire_data_${Date.now()}.csv`;
        await FileSystem.writeAsStringAsync(fileUri, csvContent);

        await Sharing.shareAsync(fileUri, {
          mimeType: 'text/csv',
          dialogTitle: 'Save Tire Pressure Data'
        });
      } else {
        // Для веб або як запасний варіант
        Alert.alert(
          'CSV Data Ready',
          `Ready to export ${allData.length} records.\n\nCopy this data and save as .csv file:`,
          [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Show Data',
              onPress: () => {
                console.log('CSV DATA:\n', csvContent);
                Alert.alert('Data in Console', 'CSV data has been logged to console. Check developer tools.');
              }
            }
          ]
        );
      }

    } catch (error) {
      console.log('CSV Export error:', error);
      // Якщо все інше не вдається, показуємо дані в alert
      const allData = await db.getAllAsync("SELECT * FROM pressure_data ORDER BY timestamp DESC LIMIT 10");
      let preview = 'First 10 records:\n\n';
      allData.forEach(record => {
        preview += `${new Date(record.timestamp).toLocaleString()} - ${record.tire}: ${record.value} bar\n`;
      });

      Alert.alert('Export Failed', `Could not create file. Data preview:\n\n${preview}`);
    }
  };

  // Встановити інтервал запису
  const setRecordingIntervalHandler = () => {
    const interval = parseFloat(intervalInput);
    if (isNaN(interval) || interval < 1 || interval > 60) {
      Alert.alert('Invalid Interval', 'Please enter a value between 1 and 60 seconds');
      return;
    }

    setRecordingInterval(interval * 1000); // Конвертуємо в мілісекунди
    setShowIntervalModal(false);
    Alert.alert('Interval Set', `Recording interval set to ${interval} seconds`);
  };

  // Симуляція тиску
  useEffect(() => {
    let interval = null;
    if (running) {
      interval = setInterval(async () => {
        const timestamp = new Date().toISOString();

        // Вставляємо дані для всіх шин
        for (const tire of tires) {
          const value = parseFloat((Math.random() * 0.7 + 1.8).toFixed(2));
          await insertPressure(tire, value, timestamp);
        }

        // Оновлюємо інтерфейс
        await fetchPressure();
        await getDatabaseInfo();

        // Оновлюємо поточний екран
        if (currentScreen === 'chart') {
          await getChartData();
        } else if (currentScreen === 'statistics') {
          await getStatistics();
        }

      }, recordingInterval);
    } else {
      clearInterval(interval);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [running, currentScreen, recordingInterval]);

  // Початкове завантаження даних
  useEffect(() => {
    const initData = async () => {
      await fetchPressure();
      await getDatabaseInfo();
    };
    initData();
  }, []);

  // Оновлення даних при зміні екрану
  useEffect(() => {
    if (currentScreen === 'chart') {
      getChartData();
    } else if (currentScreen === 'statistics') {
      getStatistics();
    }
  }, [currentScreen, timeRange]);

  // Рендер поточного екрану
  const renderCurrentScreen = () => {
    switch (currentScreen) {
      case 'monitor':
        return renderMonitorScreen();
      case 'chart':
        return renderChartScreen();
      case 'statistics':
        return renderStatisticsScreen();
      default:
        return renderMonitorScreen();
    }
  };

  // Екран моніторингу
  const renderMonitorScreen = () => (
    <View style={styles.screenContainer}>
      <View style={styles.monitorHeader}>
        <Text style={styles.screenTitle}>🚗 Real-time Monitor</Text>
        <View style={styles.controlButtons}>
          <Button
            title={running ? "🛑 Stop" : "▶️ Start"}
            onPress={() => setRunning(!running)}
            color={running ? "#ff4444" : "#44ff44"}
          />
        </View>
      </View>

      <View style={styles.statusContainer}>
        <Text style={styles.statusText}>
          Status: <Text style={{ color: running ? '#44ff44' : '#ffaa44' }}>
            {running ? 'Recording' : 'Stopped'}
          </Text>
        </Text>
        <Text style={styles.dbInfo}>{dbInfo}</Text>
        <Text style={styles.intervalInfo}>
          Recording interval: {recordingInterval / 1000} seconds
        </Text>
      </View>

      {/* Налаштування сповіщень */}
      <View style={styles.alertSettings}>
        <View style={styles.alertSettingRow}>
          <Text style={styles.alertSettingText}>Pressure Alerts</Text>
          <Switch
            value={alertsEnabled}
            onValueChange={setAlertsEnabled}
            trackColor={{ false: '#767577', true: '#81b0ff' }}
            thumbColor={alertsEnabled ? '#007AFF' : '#f4f3f4'}
          />
        </View>
        <Text style={styles.alertThresholds}>
          Critical Thresholds: Low {PRESSURE_THRESHOLDS.MIN_CRITICAL}bar | High {PRESSURE_THRESHOLDS.MAX_CRITICAL}bar
        </Text>
      </View>

      <ScrollView style={styles.recordsContainer}>
        <Text style={styles.sectionTitle}>Latest Records ({records.length})</Text>
        {records.length === 0 ? (
          <Text style={styles.noDataText}>
            No data yet. Start simulation to generate data!
          </Text>
        ) : (
          records.map((record, index) => (
            <View key={record.id} style={styles.recordItem}>
              <View style={styles.recordInfo}>
                <Text style={styles.recordTime}>
                  {new Date(record.timestamp).toLocaleTimeString()}
                </Text>
                <Text style={styles.recordTire}>{record.tire}</Text>
              </View>
              <Text style={[
                styles.recordValue,
                { color: getPressureColor(record.value) }
              ]}>
                {record.value} bar
              </Text>
            </View>
          ))
        )}

        {/* Історія сповіщень */}
        {alertsHistory.length > 0 && (
          <>
            <Text style={styles.sectionTitle}>Recent Alerts ({alertsHistory.length})</Text>
            {alertsHistory.map((alert) => (
              <View key={alert.id} style={[
                styles.alertItem,
                { backgroundColor: alert.severity === 'critical' ? '#ffebee' : '#fff3e0' }
              ]}>
                <Text style={[
                  styles.alertText,
                  { color: alert.severity === 'critical' ? '#d32f2f' : '#f57c00' }
                ]}>
                  {alert.message}
                </Text>
                <Text style={styles.alertTime}>
                  {new Date(alert.timestamp).toLocaleTimeString()}
                </Text>
              </View>
            ))}
          </>
        )}
      </ScrollView>
    </View>
  );

  // Екран графіка
  const renderChartScreen = () => (
    <View style={styles.screenContainer}>
      <Text style={styles.screenTitle}>📈 Pressure History</Text>

      <View style={styles.timeRangeSelector}>
        <Text style={styles.selectorTitle}>Time Range:</Text>
        <View style={styles.rangeButtons}>
          {Object.entries(TIME_RANGES).map(([key, value]) => (
            <TouchableOpacity
              key={value}
              style={[
                styles.rangeButton,
                timeRange === value && styles.rangeButtonActive
              ]}
              onPress={() => setTimeRange(value)}
            >
              <Text style={[
                styles.rangeButtonText,
                timeRange === value && styles.rangeButtonTextActive
              ]}>
                {key.toLowerCase()}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={true}>
        {chartData && chartData.datasets.length > 0 ? (
          <LineChart
            data={chartData}
            width={Math.max(Dimensions.get('window').width, chartData.labels.length * 50)}
            height={300}
            chartConfig={{
              backgroundColor: '#ffffff',
              backgroundGradientFrom: '#ffffff',
              backgroundGradientTo: '#ffffff',
              decimalPlaces: 2,
              color: (opacity = 1) => `rgba(0, 0, 0, ${opacity})`,
              labelColor: (opacity = 1) => `rgba(0, 0, 0, ${opacity})`,
              style: { borderRadius: 16 },
              propsForDots: { r: '4', strokeWidth: '2' },
            }}
            bezier
            style={styles.chart}
            fromZero={false}
          />
        ) : (
          <View style={styles.noChartData}>
            <Text style={styles.noDataText}>No data available for selected time range</Text>
          </View>
        )}
      </ScrollView>

      {chartData && (
        <View style={styles.chartLegend}>
          <Text style={styles.legendTitle}>Legend:</Text>
          {tires.map((tire, index) => (
            <View key={tire} style={styles.legendItem}>
              <View style={[styles.legendColor, {
                backgroundColor: `rgba(${index * 60}, ${255 - index * 60}, ${100 + index * 40}, 1)`
              }]} />
              <Text style={styles.legendText}>{tire}</Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );

  // Екран статистики
  const renderStatisticsScreen = () => (
    <View style={styles.screenContainer}>
      <Text style={styles.screenTitle}>📊 Statistics</Text>

      {statistics ? (
        <ScrollView>
          <View style={styles.overallStats}>
            <Text style={styles.statsSectionTitle}>Overall Statistics</Text>
            <View style={styles.statsGrid}>
              <View style={styles.statItem}>
                <Text style={styles.statValue}>{statistics.overall?.total_count || 0}</Text>
                <Text style={styles.statLabel}>Total Records</Text>
              </View>
              <View style={styles.statItem}>
                <Text style={styles.statValue}>{statistics.overall?.overall_min?.toFixed(2) || '0.00'}</Text>
                <Text style={styles.statLabel}>Min Pressure</Text>
              </View>
              <View style={styles.statItem}>
                <Text style={styles.statValue}>{statistics.overall?.overall_max?.toFixed(2) || '0.00'}</Text>
                <Text style={styles.statLabel}>Max Pressure</Text>
              </View>
              <View style={styles.statItem}>
                <Text style={styles.statValue}>{statistics.overall?.overall_avg?.toFixed(2) || '0.00'}</Text>
                <Text style={styles.statLabel}>Average</Text>
              </View>
            </View>
          </View>

          <View style={styles.alertStats}>
            <Text style={styles.statsSectionTitle}>Alert Statistics</Text>
            <View style={styles.statsGrid}>
              <View style={styles.statItem}>
                <Text style={styles.statValue}>{statistics.alerts.total_alerts}</Text>
                <Text style={styles.statLabel}>Total Alerts</Text>
              </View>
              <View style={styles.statItem}>
                <Text style={styles.statValue}>{statistics.alerts.low_alerts}</Text>
                <Text style={styles.statLabel}>Low Pressure</Text>
              </View>
              <View style={styles.statItem}>
                <Text style={styles.statValue}>{statistics.alerts.high_alerts}</Text>
                <Text style={styles.statLabel}>High Pressure</Text>
              </View>
              <View style={styles.statItem}>
                <Text style={styles.statValue}>
                  {statistics.overall?.total_count ?
                    ((statistics.alerts.total_alerts / statistics.overall.total_count) * 100).toFixed(1) : '0.0'}%
                </Text>
                <Text style={styles.statLabel}>Alert Rate</Text>
              </View>
            </View>
          </View>

          <View style={styles.tireStats}>
            <Text style={styles.statsSectionTitle}>Per Tire Statistics</Text>
            {statistics.tireStats.map((tireStat, index) => (
              <View key={tireStat.tire} style={styles.tireStatItem}>
                <Text style={styles.tireName}>{tireStat.tire}</Text>
                <View style={styles.tireStatDetails}>
                  <Text style={styles.tireStatText}>Records: {tireStat.count}</Text>
                  <Text style={styles.tireStatText}>Min: {parseFloat(tireStat.min).toFixed(2)} bar</Text>
                  <Text style={styles.tireStatText}>Max: {parseFloat(tireStat.max).toFixed(2)} bar</Text>
                  <Text style={styles.tireStatText}>Avg: {parseFloat(tireStat.avg).toFixed(2)} bar</Text>
                </View>
              </View>
            ))}
          </View>
        </ScrollView>
      ) : (
        <Text style={styles.noDataText}>No statistics available</Text>
      )}
    </View>
  );

  // Допоміжна функція для кольору тиску
  const getPressureColor = (value) => {
    if (value > PRESSURE_THRESHOLDS.MAX_CRITICAL) return '#ff4444';
    if (value < PRESSURE_THRESHOLDS.MIN_CRITICAL) return '#ff4444';
    if (value > PRESSURE_THRESHOLDS.MAX_SAFE) return '#ffaa44';
    if (value < PRESSURE_THRESHOLDS.MIN_SAFE) return '#ffaa44';
    return '#44ff44';
  };

  // Модальне вікно для встановлення інтервалу
  const renderIntervalModal = () => (
    <Modal
      visible={showIntervalModal}
      transparent={true}
      animationType="slide"
      onRequestClose={() => setShowIntervalModal(false)}
    >
      <View style={styles.modalOverlay}>
        <View style={styles.modalContent}>
          <Text style={styles.modalTitle}>Set Recording Interval</Text>
          <Text style={styles.modalSubtitle}>Enter interval in seconds (1-60):</Text>

          <TextInput
            style={styles.intervalInput}
            value={intervalInput}
            onChangeText={setIntervalInput}
            keyboardType="numeric"
            placeholder="Enter seconds"
          />

          <View style={styles.modalButtons}>
            <Button
              title="Cancel"
              onPress={() => setShowIntervalModal(false)}
              color="#666"
            />
            <Button
              title="Set Interval"
              onPress={setRecordingIntervalHandler}
              color="#007AFF"
            />
          </View>
        </View>
      </View>
    </Modal>
  );

  return (
    <View style={{ flex: 1, backgroundColor: '#f5f5f5' }}>
      {/* Навігація */}
      <View style={styles.navigation}>
        <TouchableOpacity
          style={[styles.navButton, currentScreen === 'monitor' && styles.navButtonActive]}
          onPress={() => setCurrentScreen('monitor')}
        >
          <Text style={[styles.navButtonText, currentScreen === 'monitor' && styles.navButtonTextActive]}>
            📱 Monitor
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.navButton, currentScreen === 'chart' && styles.navButtonActive]}
          onPress={() => setCurrentScreen('chart')}
        >
          <Text style={[styles.navButtonText, currentScreen === 'chart' && styles.navButtonTextActive]}>
            📈 Chart
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.navButton, currentScreen === 'statistics' && styles.navButtonActive]}
          onPress={() => setCurrentScreen('statistics')}
        >
          <Text style={[styles.navButtonText, currentScreen === 'statistics' && styles.navButtonTextActive]}>
            📊 Stats
          </Text>
        </TouchableOpacity>
      </View>

      {/* Основний контент */}
      {renderCurrentScreen()}

      {/* Загальні кнопки */}
      <View style={styles.footerButtons}>
        <Button title="⏱️ Set Interval" onPress={() => setShowIntervalModal(true)} color="#666" />
        <Button title="🗑️ Clear Data" onPress={clearAllData} color="#ff4444" />
        <Button title="📤 Export CSV" onPress={exportDataAsCSV} color="#007AFF" />
      </View>

      {/* Модальне вікно інтервалу */}
      {renderIntervalModal()}
    </View>
  );
};

const styles = StyleSheet.create({
  navigation: {
    flexDirection: 'row',
    backgroundColor: 'white',
    padding: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#ddd',
  },
  navButton: {
    flex: 1,
    padding: 12,
    alignItems: 'center',
    borderRadius: 8,
    marginHorizontal: 4,
  },
  navButtonActive: {
    backgroundColor: '#007AFF',
  },
  navButtonText: {
    fontSize: 14,
    fontWeight: '500',
    color: '#666',
  },
  navButtonTextActive: {
    color: 'white',
    fontWeight: 'bold',
  },
  screenContainer: {
    flex: 1,
    padding: 16,
  },
  screenTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    textAlign: 'center',
    marginBottom: 16,
  },
  monitorHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  controlButtons: {
    width: 100,
  },
  statusContainer: {
    backgroundColor: 'white',
    padding: 12,
    borderRadius: 8,
    marginBottom: 16,
  },
  statusText: {
    fontSize: 16,
    fontWeight: 'bold',
    marginBottom: 8,
  },
  dbInfo: {
    fontSize: 12,
    color: '#666',
    marginBottom: 4,
  },
  intervalInfo: {
    fontSize: 12,
    color: '#007AFF',
    fontWeight: '500',
  },
  alertSettings: {
    backgroundColor: 'white',
    padding: 12,
    borderRadius: 8,
    marginBottom: 16,
  },
  alertSettingRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  alertSettingText: {
    fontSize: 16,
    fontWeight: '500',
  },
  alertThresholds: {
    fontSize: 12,
    color: '#666',
    textAlign: 'center',
  },
  recordsContainer: {
    flex: 1,
    backgroundColor: 'white',
    borderRadius: 8,
    padding: 12,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    marginBottom: 12,
    marginTop: 8,
  },
  recordItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#eee',
  },
  recordInfo: {
    flex: 1,
  },
  recordTime: {
    fontSize: 12,
    color: '#666',
  },
  recordTire: {
    fontSize: 14,
    fontWeight: 'bold',
  },
  recordValue: {
    fontSize: 16,
    fontWeight: 'bold',
  },
  alertItem: {
    padding: 10,
    borderRadius: 6,
    marginBottom: 8,
    borderLeftWidth: 4,
    borderLeftColor: '#ff4444',
  },
  alertText: {
    fontSize: 14,
    fontWeight: '500',
    marginBottom: 4,
  },
  alertTime: {
    fontSize: 11,
    color: '#666',
  },
  timeRangeSelector: {
    backgroundColor: 'white',
    padding: 12,
    borderRadius: 8,
    marginBottom: 16,
  },
  selectorTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    marginBottom: 8,
  },
  rangeButtons: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  rangeButton: {
    flex: 1,
    padding: 10,
    alignItems: 'center',
    backgroundColor: '#f0f0f0',
    marginHorizontal: 4,
    borderRadius: 6,
  },
  rangeButtonActive: {
    backgroundColor: '#007AFF',
  },
  rangeButtonText: {
    fontSize: 14,
    fontWeight: '500',
  },
  rangeButtonTextActive: {
    color: 'white',
    fontWeight: 'bold',
  },
  chart: {
    marginVertical: 8,
    borderRadius: 16,
  },
  noChartData: {
    height: 300,
    justifyContent: 'center',
    alignItems: 'center',
  },
  chartLegend: {
    backgroundColor: 'white',
    padding: 12,
    borderRadius: 8,
    marginTop: 16,
  },
  legendTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    marginBottom: 8,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 4,
  },
  legendColor: {
    width: 16,
    height: 16,
    borderRadius: 8,
    marginRight: 8,
  },
  legendText: {
    fontSize: 14,
  },
  overallStats: {
    backgroundColor: 'white',
    padding: 16,
    borderRadius: 8,
    marginBottom: 16,
  },
  alertStats: {
    backgroundColor: 'white',
    padding: 16,
    borderRadius: 8,
    marginBottom: 16,
  },
  statsSectionTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    marginBottom: 12,
  },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
  },
  statItem: {
    width: '48%',
    backgroundColor: '#f8f9fa',
    padding: 12,
    borderRadius: 8,
    alignItems: 'center',
    marginBottom: 8,
  },
  statValue: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#007AFF',
  },
  statLabel: {
    fontSize: 12,
    color: '#666',
    marginTop: 4,
  },
  tireStats: {
    backgroundColor: 'white',
    padding: 16,
    borderRadius: 8,
  },
  tireStatItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#eee',
  },
  tireName: {
    fontSize: 14,
    fontWeight: 'bold',
    width: '40%',
  },
  tireStatDetails: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
  },
  tireStatText: {
    fontSize: 12,
    color: '#666',
    width: '48%',
    marginBottom: 4,
  },
  noDataText: {
    textAlign: 'center',
    color: 'gray',
    fontStyle: 'italic',
    marginTop: 20,
  },
  footerButtons: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    padding: 16,
    backgroundColor: 'white',
    borderTopWidth: 1,
    borderTopColor: '#ddd',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalContent: {
    backgroundColor: 'white',
    padding: 20,
    borderRadius: 12,
    width: '80%',
    maxWidth: 300,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    marginBottom: 8,
    textAlign: 'center',
  },
  modalSubtitle: {
    fontSize: 14,
    color: '#666',
    marginBottom: 16,
    textAlign: 'center',
  },
  intervalInput: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 6,
    padding: 12,
    fontSize: 16,
    marginBottom: 16,
    textAlign: 'center',
  },
  modalButtons: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
});

export default function App() {
  return (
    <SQLiteProvider
      databaseName="tirePressure.db"
      onInit={async (db) => {
        try {
          await db.execAsync(`
            CREATE TABLE IF NOT EXISTS pressure_data (
              id INTEGER PRIMARY KEY NOT NULL,
              tire TEXT NOT NULL,
              value REAL NOT NULL,
              timestamp TEXT NOT NULL
            );
          `);
          console.log('Database initialized successfully');
        } catch (error) {
          console.log('Database init error:', error);
        }
      }}
    >
      <View style={{ flex: 1 }}>
        <TireSimulator />
      </View>
    </SQLiteProvider>
  );
}