//MODEL: RESPONSE
export default class response {
  static error(_message) {
    return new response("500", _message).toJSON();
  }

  static success(_object) {
    return new response("200", _object).toJSON();
  }

  constructor(_status, _value) {
    this.status = _status;
    this.value = _value;
  }

  toJSON() {
    return { status: this.status, value: this.value };
  }
}
