// ข้อผิดพลาดที่ส่งข้อความให้ผู้ใช้อ่านได้ตรงๆ
export class Oops extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
