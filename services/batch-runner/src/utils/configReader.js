import fs from 'fs';
import yaml from 'js-yaml';

export default function getUserConfig(_userConfigFilePath) {
    let config;

    try {
        // Check if the file exists
        if (!fs.existsSync(_userConfigFilePath)) {
            throw Error(`Configuration file not found: ${_userConfigFilePath}`);
        }

        // Load and parse the YAML configuration file
        config = yaml.load(fs.readFileSync(_userConfigFilePath, 'utf8'));
    } catch (error) {
        // Log and rethrow the error related to file reading or parsing
        console.error('Error reading or parsing the configuration file:', error.message);
        throw Error('Failed to load the configuration file. Please ensure the file exists and is valid YAML.');
    }

    try {
        // Validate the configuration
        if (!config.paths.CONFIG_JSON_PATH) {
            throw Error('Configuration validation failed: CONFIG_JSON_PATH is required.');
        }
    } catch (error) {
        // Log and rethrow the error related to configuration validation
        console.error('Error validating the configuration:', error.message);
        throw Error('Invalid configuration. Ensure CONFIG_JSON_PATH is specified.');
    }

    return config;
};
