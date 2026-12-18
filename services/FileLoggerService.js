const fs = require('fs').promises;
const path = require('path');

/**
 * Class FileLoggerService
 * Mengelola operasi CRUD asynchronous pada file JSON riwayat aktivitas optimasi.
 */
class FileLoggerService {
  constructor() {
    this.dirPath = path.join(__dirname, '..', 'data');
    this.filePath = path.join(this.dirPath, 'activity_logs.json');
  }

  // Memastikan file JSON tersedia (Create jika belum ada)
  async initFile() {
    try {
      await fs.mkdir(this.dirPath, { recursive: true });
      await fs.access(this.filePath);
    } catch {
      await fs.writeFile(this.filePath, JSON.stringify([], null, 2), 'utf-8');
    }
  }

  // READ: Membaca seluruh catatan aktivitas dari file JSON
  async readLogs() {
    await this.initFile();
    const rawData = await fs.readFile(this.filePath, 'utf-8');
    try {
      return JSON.parse(rawData);
    } catch {
      return [];
    }
  }

  // CREATE / UPDATE: Menambahkan catatan aktivitas baru ke file JSON
  async appendLog(action, scenarioTitle, detail) {
    const logs = await this.readLogs();
    const newEntry = {
      id: Date.now().toString(),
      timestamp: new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }),
      action,
      scenarioTitle,
      detail
    };
    logs.unshift(newEntry);
    // Simpan maksimal 25 riwayat terbaru agar file tetap ringan
    const trimmedLogs = logs.slice(0, 25);
    await fs.writeFile(this.filePath, JSON.stringify(trimmedLogs, null, 2), 'utf-8');
    return newEntry;
  }

  // DELETE: Menghapus satu catatan aktivitas berdasarkan ID
  async deleteLog(logId) {
    const logs = await this.readLogs();
    const filteredLogs = logs.filter((item) => item.id !== logId);
    await fs.writeFile(this.filePath, JSON.stringify(filteredLogs, null, 2), 'utf-8');
  }
}

module.exports = new FileLoggerService();