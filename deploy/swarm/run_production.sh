#!/bin/bash

# Define stack name and compose file
STACK_NAME="codd-cluster"
COMPOSE_FILE="$(dirname "$0")/docker-compose.swarm.yml"
# MSSQL_PASSWORD and PG_PASSWORD must be exported in the shell (docker stack deploy does not read .env)

# Run building image

# Check if Docker is running
if ! docker info > /dev/null 2>&1; then
    echo "Docker is not running. Please start Docker and try again."
    exit 1
fi

# Check if Docker Swarm is initialized
if ! docker info | grep -q 'Swarm: active'; then
    echo "Docker Swarm is not active. Initializing Docker Swarm..."
    docker swarm init
    if [ $? -ne 0 ]; then
        echo "Failed to initialize Docker Swarm. Exiting."
        exit 1
    fi
fi

# Deploy the stack
echo "Deploying stack $STACK_NAME using compose file $COMPOSE_FILE..."
docker stack deploy --with-registry-auth -c $COMPOSE_FILE $STACK_NAME
if [ $? -eq 0 ]; then
    echo "Deployment successful."
else
    echo "Failed to deploy stack. Please check the logs above for errors."
    exit 1
fi
