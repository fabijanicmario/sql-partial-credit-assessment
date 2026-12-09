// Import express
import express from "express";

// Define the port
const PORT = 3902;

export default class HealthCheckService {
  constructor() {
    this.app = express();
    this.app.get("/", (req, res) => {
      res.send("Server is up and running!");
    });
    this.app = this.app.listen(PORT, () => {
        console.log(`Healthcheck is running on port ${PORT}`);
      });
  }

  close() {
    if (this.app) {
      this.app.close((err) => {
        console.log("server closed");
        process.exit(err ? 1 : 0);
      });
    }
    console.log("Healthcheck service is closed.");
  }
}
