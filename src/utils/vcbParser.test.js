const test = require('node:test');
const assert = require('node:assert/strict');
const { parseVietcombankEmail, parseQuickIncomeInput } = require('./vcbParser');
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

test('parses real Vietcombank SMS Banking messages (INCOME & EXPENSE & 2-digit year)', () => {
  const smsIn = parseVietcombankEmail({
    subject: 'Vietcombank',
    text: 'SD TK 1012345678 +5,500,000VND luc 13-12-2026 17:45:12. SD 28,450,000VND. Ref MBVCB.123456.NGUYEN VAN A chuyen tien hop dong',
  });
  assert.ok(smsIn);
  assert.equal(smsIn.type, 'INCOME');
  assert.equal(smsIn.amount, 5500000);
  assert.equal(smsIn.balanceAfter, 28450000);
  assert.equal(toVnDateKey(smsIn.transactionDate), '2026-12-13');
  assert.match(smsIn.description, /NGUYEN VAN A chuyen tien hop dong/i);

  const smsShortYear = parseVietcombankEmail({
    subject: 'Vietcombank',
    text: 'TK 1012345678 GD: +1,200,000VND 13/12/26 17:55 SD: 31,300,000VND ND: NGUYEN THI B tra tien hang',
  });
  assert.ok(smsShortYear);
  assert.equal(smsShortYear.type, 'INCOME');
  assert.equal(smsShortYear.amount, 1200000);
  assert.equal(toVnDateKey(smsShortYear.transactionDate), '2026-12-13');
  assert.equal(smsShortYear.description, 'NGUYEN THI B tra tien hang');

  const otp = parseVietcombankEmail({
    subject: 'Vietcombank',
    text: 'Ma OTP cua Quy khach la 482910. Hieu luc trong 2 phut. Khong chia se ma nay.',
  });
  assert.equal(otp, null);
});

test('parseQuickIncomeInput recognizes Vietnamese amount formats automatically', () => {
  assert.deepEqual(parseQuickIncomeInput('500000'), {
    amount: 500000,
    description: 'Tiền vào (nhập nhanh)',
  });
  assert.deepEqual(parseQuickIncomeInput('5.000.000 Khach coc'), {
    amount: 5000000,
    description: 'Khach coc',
  });
  assert.deepEqual(parseQuickIncomeInput('500k'), {
    amount: 500000,
    description: 'Tiền vào (nhập nhanh)',
  });
  assert.deepEqual(parseQuickIncomeInput('2.5tr Anh Minh thanh toan'), {
    amount: 2500000,
    description: 'Anh Minh thanh toan',
  });
  assert.deepEqual(parseQuickIncomeInput('1tr5 tien hang'), {
    amount: 1500000,
    description: 'tien hang',
  });
  assert.deepEqual(parseQuickIncomeInput('2,5m'), {
    amount: 2500000,
    description: 'Tiền vào (nhập nhanh)',
  });
  assert.equal(parseQuickIncomeInput('hello'), null);
  assert.equal(parseQuickIncomeInput('5'), null);
  assert.equal(parseQuickIncomeInput('/menu'), null);
  assert.equal(parseQuickIncomeInput('-500k'), null);
});
