# DOHVATI IMAGE
FROM nikolaik/python-nodejs:python3.8-nodejs18


COPY ./ /usr/src/app/

# RADNI DIR
WORKDIR /usr/src/app

# INSTALACIJA PAKETA
RUN npm install -g nodemon
RUN npm install

# BACKGROUND
CMD nodemon -L src/bootstrap.js
