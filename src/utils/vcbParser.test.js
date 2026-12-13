const test = require('node:test');
const assert = require('node:assert/strict');
const { parseVietcombankEmail } = require('./vcbParser');
const { matchExcludeKeyword } = require('./text');
const { toVnDateKey } = require('./date');

test('parses VCB Digibank Payment Receipt (Biên lai chuyển tiền qua tài khoản)', () => {
  const tx = parseVietcombankEmail({
    subject: 'Biên lai chuyển tiền qua tài khoản',
    text: `Biên lai chuyển tiền qua tài khoản
(Payment Receipt)

Ngày, giờ giao dịch
Trans. Date, Time 16:05 Chủ Nhật 13/12/2026 Số lệnh giao dịch
Order Number 5812930123 Tài khoản nguồn
Debit Account 1012345678 Tên người chuyển tiền
Remitter’s name NGUYEN VAN A Tài khoản người hưởng
Credit Account 19031234567890 Tên người hưởng
Beneficiary Name NGUYEN VAN B Tên ngân hàng hưởng
Beneficiary Bank Name Techcombank Số tiền
Amount 100,000 VND Loại phí
Charge Code Người chuyển trả
Số tiền phí
Charge Amount 0 VND Nội dung chuyển tiền
Details of Payment Cho vay anh Nam sua xe

Cám ơn Quý khách đã sử dụng dịch vụ của Vietcombank!`,
  });

  assert.ok(tx);
  assert.equal(tx.type, 'EXPENSE');
  assert.equal(tx.amount, 100000);
  assert.equal(toVnDateKey(tx.transactionDate), '2026-12-13');
  assert.equal(tx.description, 'NGUYEN VAN B — Cho vay anh Nam sua xe');
  assert.equal(
    matchExcludeKeyword(tx.description, ['cho vay', 'muon tien', 'tra no', 'noi bo']),
    'cho vay'
  );
});

test('parses VCB balance alert (+INCOME) and ignores promo emails', () => {
  const inc = parseVietcombankEmail({
    subject: 'Vietcombank: Thông báo biến động số dư',
    text: 'Số dư TK VCB 1012345678 thay đổi +5,500,000 VND lúc 13/12/2026 10:00:00. Số dư hiện tại: 25,000,000 VND. Ref: Thanh toan hop dong',
  });
  assert.ok(inc);
  assert.equal(inc.type, 'INCOME');
  assert.equal(inc.amount, 5500000);
  assert.equal(inc.balanceAfter, 25000000);

  const promo = parseVietcombankEmail({
    subject: '[QC] Tiền gửi sinh lời Vietcombank',
    text: 'Ưu đãi hoàn tiền 1.000.000 VND khi mở thẻ',
  });
  assert.equal(promo, null);
});
