## Dạng vô định là gì

Khi thay trực tiếp mà nhận được một trong các dạng

$$\frac{0}{0}, \quad \frac{\infty}{\infty}, \quad \infty - \infty, \quad 0 \cdot \infty, \quad 1^{\infty}$$

thì chưa thể kết luận: giới hạn có thể là bất kỳ số nào hoặc không tồn tại. Ta phải **biến đổi biểu thức** để khử dạng vô định.

## Dạng 0/0 với phân thức: phân tích nhân tử

Tử và mẫu cùng bằng $0$ tại $x = a$ nên cùng chứa nhân tử $(x - a)$. Rút gọn nhân tử đó rồi thay trực tiếp.

**Ví dụ 1.**

$$\lim_{x \to 2} \frac{x^2 - 4}{x - 2} = \lim_{x \to 2} \frac{(x - 2)(x + 2)}{x - 2} = \lim_{x \to 2} (x + 2) = 4.$$

## Dạng 0/0 có căn thức: nhân liên hợp

**Ví dụ 2.**

$$\lim_{x \to 0} \frac{\sqrt{x + 4} - 2}{x} = \lim_{x \to 0} \frac{(x + 4) - 4}{x\left(\sqrt{x + 4} + 2\right)} = \lim_{x \to 0} \frac{1}{\sqrt{x + 4} + 2} = \frac{1}{4}.$$

## Dạng ∞/∞: chia cho lũy thừa cao nhất

**Ví dụ 3.** Chia cả tử và mẫu cho $x^2$:

$$\lim_{x \to \infty} \frac{3x^2 + x}{2x^2 - 5} = \lim_{x \to \infty} \frac{3 + \frac{1}{x}}{2 - \frac{5}{x^2}} = \frac{3}{2}.$$

Quy tắc nhanh với phân thức đa thức khi $x \to \infty$: bậc tử nhỏ hơn bậc mẫu thì giới hạn bằng $0$; bằng nhau thì bằng tỉ số hệ số bậc cao nhất; bậc tử lớn hơn thì giới hạn là vô cực.

## Dạng ∞ − ∞: đưa về phân thức

**Ví dụ 4.**

$$\lim_{x \to +\infty} \left(\sqrt{x^2 + x} - x\right) = \lim_{x \to +\infty} \frac{x}{\sqrt{x^2 + x} + x} = \lim_{x \to +\infty} \frac{1}{\sqrt{1 + \frac{1}{x}} + 1} = \frac{1}{2}.$$

## Các giới hạn đặc biệt

$$\lim_{x \to 0} \frac{\sin x}{x} = 1, \qquad \lim_{x \to \infty} \left(1 + \frac{1}{x}\right)^{x} = e, \qquad \lim_{x \to 0} \frac{e^x - 1}{x} = 1, \qquad \lim_{x \to 0} \frac{\ln(1 + x)}{x} = 1.$$

**Ví dụ 5.** $\displaystyle \lim_{x \to 0} \frac{\sin 3x}{x} = \lim_{x \to 0} 3 \cdot \frac{\sin 3x}{3x} = 3.$

**Ví dụ 6 (dạng $1^\infty$).** Đặt $t = \dfrac{x}{2}$:

$$\lim_{x \to \infty} \left(1 + \frac{2}{x}\right)^{x} = \lim_{t \to \infty} \left[\left(1 + \frac{1}{t}\right)^{t}\right]^{2} = e^2.$$

## Vô cùng bé tương đương

Khi $x \to 0$, các đại lượng sau tương đương với nhau (ký hiệu $\sim$, tỉ số dần về $1$):

- $\sin x \sim x$, $\tan x \sim x$, $\arcsin x \sim x$, $\arctan x \sim x$
- $1 - \cos x \sim \dfrac{x^2}{2}$
- $e^x - 1 \sim x$, $\ln(1 + x) \sim x$
- $(1 + x)^{\alpha} - 1 \sim \alpha x$

Được phép thay tương đương trong **tích và thương**, không được thay trong **tổng và hiệu**.

**Ví dụ 7.** $\displaystyle \lim_{x \to 0} \frac{1 - \cos x}{x \tan x} = \lim_{x \to 0} \frac{\frac{x^2}{2}}{x \cdot x} = \frac{1}{2}.$

**Ví dụ 8 (cảnh báo).** Với $\displaystyle \lim_{x \to 0} \frac{\tan x - \sin x}{x^3}$, nếu thay $\tan x \sim x$ và $\sin x \sim x$ trong hiệu sẽ được $0$, sai. Cách đúng: $\tan x - \sin x = \tan x\,(1 - \cos x) \sim x \cdot \dfrac{x^2}{2}$, nên giới hạn bằng $\dfrac{1}{2}$.

## Lỗi thường gặp

- Kết luận ngay khi gặp $\frac{0}{0}$ thay vì biến đổi.
- Thay vô cùng bé tương đương trong tổng hoặc hiệu.
- Quên rằng $\sqrt{x^2} = |x|$, dẫn tới sai dấu khi $x \to -\infty$.

## Tóm tắt

- $\frac{0}{0}$: phân tích nhân tử, nhân liên hợp hoặc dùng tương đương.
- $\frac{\infty}{\infty}$: chia cho lũy thừa cao nhất.
- $1^\infty$: đưa về dạng $\left(1 + \frac{1}{t}\right)^t \to e$.

## Câu hỏi kiểm tra

Câu 1: $\displaystyle \lim_{x \to 1} \frac{x^2 - 1}{x^2 - x}$ bằng bao nhiêu?
A. $1$
B. $0$
C. $2$
D. $\infty$
Đáp án: C
Giải thích: $\dfrac{(x - 1)(x + 1)}{x(x - 1)} = \dfrac{x + 1}{x} \to \dfrac{2}{1} = 2$.

Câu 2: $\displaystyle \lim_{x \to \infty} \frac{2x^3 + 1}{5x^3 - x}$ bằng bao nhiêu?
A. $\frac{2}{5}$
B. $0$
C. $\infty$
D. $\frac{5}{2}$
Đáp án: A
Giải thích: Tử và mẫu cùng bậc 3, giới hạn bằng tỉ số hệ số bậc cao nhất $\dfrac{2}{5}$.

Câu 3: $\displaystyle \lim_{x \to 0} \frac{\ln(1 + 4x)}{2x}$ bằng bao nhiêu?
A. $4$
B. $\frac{1}{2}$
C. $1$
D. $2$
Đáp án: D
Giải thích: $\ln(1 + 4x) \sim 4x$ nên biểu thức tương đương $\dfrac{4x}{2x} = 2$.

Câu 4: $\displaystyle \lim_{x \to \infty} \left(1 + \frac{1}{3x}\right)^{x}$ bằng gì?
A. $e$
B. $e^{1/3}$
C. $e^{3}$
D. $1$
Đáp án: B
Giải thích: Đặt $t = 3x$, biểu thức thành $\left[\left(1 + \frac{1}{t}\right)^{t}\right]^{1/3} \to e^{1/3}$.
