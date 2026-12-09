import yaml from 'js-yaml';

export default function getUserConfig(_userConfigFilePath) {
    let config;

    try {
        // Load and parse the YAML configuration file
        config = yaml.load(_userConfigFilePath);

    } catch (error) {
        // Log and rethrow the error related to file reading or parsing
        console.error('Error reading or parsing the configuration file:', error.message);
        throw Error('Failed to load the configuration file. Please ensure the file exists and is valid YAML.');
    }

    return config;
};
