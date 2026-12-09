#!/bin/bash

# Define the registry URL
registry_url="localhost:5000"
registry_api="$registry_url/v2/_catalog"

# Check if Docker registry is up and running
if ! curl --fail --silent "$registry_api" > /dev/null; then
    echo "[❌] Error: Docker registry is not running."
    echo "[🛠️] Action: Start the registry using 'docker compose -f docker-compose.registry.yml up -d'."
    exit 1
else
    echo "[✅] Notification: Docker registry is running."
fi

# Echo what we are doing
echo "[⚙️] Action: Building Docker images for repositories"

# Define an array of repository directories
# "service directory:image name" (image names are the ones used in docker-compose.swarm.yml)
repositories=("broker:c-rabbit" "orchestrator:c-brain" "parser:c-parser" "static-analysis:c-static-analysis" "dynamic-analysis:c-dynamic-analysis")
SERVICES_DIR="$(cd "$(dirname "$0")/../../services" && pwd)"

# Loop through the repository array
for entry in "${repositories[@]}"
do
    dir="${entry%%:*}"; repo="${entry##*:}"
    echo "[🚧] Action: Building Docker image for $repo"

    # Check if Dockerfile exists
    dockerfile_path="$SERVICES_DIR/$dir/Dockerfile.build"
    if [ ! -f "$dockerfile_path" ]; then
        echo "[❌] Error: Dockerfile not found at $dockerfile_path"
        continue
    fi

    # Build the Docker image
    docker build -f "$dockerfile_path" -t "$registry_url/$repo:latest" "$SERVICES_DIR/$dir" --no-cache
    
    # Check if build was successful
    if [ $? -eq 0 ]; then
        echo "[✅] Notification: Successfully built $repo"
        # Publish the Docker image to the local registry
        docker push "$registry_url/$repo:latest"
        if [ $? -ne 0 ]; then
            echo "[❌] Notification: Failed to push $repo to $registry_url"
            continue
        fi
        echo "[✅] Notification: Successfully pushed $repo to $registry_url"
    else
        echo "[❌] Notification: Failed to build $repo"
        echo "[❌] Notification: Check what went wrong and try again."
        exit 1
    fi
done

echo "[✅] Notification: All operations completed successfully."
