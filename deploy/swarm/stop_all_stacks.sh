#!/bin/bash

# Check if Docker is running
if ! docker info > /dev/null 2>&1; then
    echo "Docker is not running. Please start Docker and try again."
    exit 1
fi

# Check if Docker Swarm is active
if ! docker info | grep -q 'Swarm: active'; then
    echo "Docker Swarm is not active. No stacks to remove."
    exit 0
fi

# Get list of all stacks
STACKS=$(docker stack ls --format "{{.Name}}" 2>/dev/null)

if [ -z "$STACKS" ]; then
    echo "No stacks found to remove."
    exit 0
fi

echo "Found the following stacks:"
echo "$STACKS"
echo

# Remove each stack
for STACK in $STACKS; do
    echo "Removing stack: $STACK"
    docker stack rm $STACK
    if [ $? -eq 0 ]; then
        echo "Successfully removed stack: $STACK"
    else
        echo "Failed to remove stack: $STACK"
    fi
done

echo "All stacks removal completed." 