## Khái niệm giới hạn

Ta viết $\displaystyle \lim_{x \to a} f(x) = L$ nếu giá trị $f(x)$ tiến gần $L$ tùy ý khi $x$ đủ gần $a$ (với $x \neq a$). Giới hạn mô tả **xu hướng** của hàm gần điểm $a$, không phụ thuộc giá trị $f(a)$, thậm chí $f$ không cần xác định tại $a$.

**Định nghĩa chính xác (ε–δ).** $\displaystyle \lim_{x \to a} f(x) = L$ nếu với mọi $\varepsilon > 0$ tồn tại $\delta > 0$ sao cho

$$0 < |x - a| < \delta \implies |f(x) - L| < \varepsilon.$$

Hiểu nôm na: muốn $f(x)$ sai khác $L$ ít hơn $\varepsilon$, chỉ cần chọn $x$ đủ gần $a$ (trong khoảng $\delta$).

## Ví dụ 1: kiểm chứng bằng định nghĩa

Chứng tỏ $\displaystyle \lim_{x \to 2} (3x - 1) = 5$.

- Ta có $|f(x) - 5| = |3x - 6| = 3|x - 2|$.
- Muốn $3|x - 2| < \varepsilon$, chỉ cần $|x - 2| < \dfrac{\varepsilon}{3}$.
- Chọn $\delta = \dfrac{\varepsilon}{3}$ là thỏa mãn định nghĩa.

## Giới hạn một phía

- Giới hạn trái $\displaystyle \lim_{x \to a^-} f(x)$: $x$ tiến tới $a$ từ bên trái ($x < a$).
- Giới hạn phải $\displaystyle \lim_{x \to a^+} f(x)$: $x$ tiến tới $a$ từ bên phải ($x > a$).

Giới hạn $\displaystyle \lim_{x \to a} f(x)$ tồn tại **khi và chỉ khi** hai giới hạn một phía cùng tồn tại và bằng nhau.

**Ví dụ 2.** Với $f(x) = \dfrac{|x|}{x}$: khi $x > 0$ thì $f(x) = 1$, khi $x < 0$ thì $f(x) = -1$. Do đó

$$\lim_{x \to 0^+} f(x) = 1, \qquad \lim_{x \to 0^-} f(x) = -1,$$

hai giới hạn khác nhau nên $\displaystyle \lim_{x \to 0} \frac{|x|}{x}$ không tồn tại.

## Giới hạn vô cực và giới hạn tại vô cực

- $\displaystyle \lim_{x \to 0^+} \frac{1}{x} = +\infty$ và $\displaystyle \lim_{x \to 0^-} \frac{1}{x} = -\infty$: hàm tăng (giảm) không bị chặn.
- $\displaystyle \lim_{x \to +\infty} \frac{1}{x} = 0$: hàm tiến về $0$ khi $x$ lớn dần.

## Quy tắc tính giới hạn

Nếu $\displaystyle \lim_{x \to a} f(x) = L$ và $\displaystyle \lim_{x \to a} g(x) = M$ (hữu hạn) thì:

- $\lim (f \pm g) = L \pm M$, $\lim (f \cdot g) = L \cdot M$, $\lim (c f) = c L$.
- $\lim \dfrac{f}{g} = \dfrac{L}{M}$ nếu $M \neq 0$.
- $\lim f^n = L^n$ và $\lim \sqrt[n]{f} = \sqrt[n]{L}$ (với $L \ge 0$ khi $n$ chẵn).

Hàm sơ cấp liên tục tại mọi điểm thuộc tập xác định, nên nếu $a \in D_f$ ta chỉ cần **thay trực tiếp**: $\displaystyle \lim_{x \to a} f(x) = f(a)$.

**Ví dụ 3.** $\displaystyle \lim_{x \to 1} \frac{x^2 + 3x}{x + 1} = \frac{1 + 3}{1 + 1} = 2.$

## Định lý kẹp

Nếu $g(x) \le f(x) \le h(x)$ gần $a$ và $\displaystyle \lim_{x \to a} g(x) = \lim_{x \to a} h(x) = L$ thì $\displaystyle \lim_{x \to a} f(x) = L$.

**Ví dụ 4.** Vì $-1 \le \sin\frac{1}{x} \le 1$ nên $-x^2 \le x^2 \sin\frac{1}{x} \le x^2$. Hai biên đều tiến về $0$ khi $x \to 0$, nên

$$\lim_{x \to 0} x^2 \sin\frac{1}{x} = 0.$$

## Lỗi thường gặp

- Thay trực tiếp ra dạng $\frac{0}{0}$ rồi kết luận "không tồn tại". Đó là dạng vô định, cần biến đổi tiếp (bài sau).
- Quên xét hai phía với hàm có trị tuyệt đối hoặc hàm cho bởi nhiều công thức.
- Đồng nhất giới hạn với $f(a)$ khi hàm không liên tục tại $a$.

## Tóm tắt

- Giới hạn mô tả xu hướng của $f(x)$ khi $x \to a$, không phụ thuộc $f(a)$.
- Giới hạn tồn tại khi giới hạn trái bằng giới hạn phải.
- Dùng quy tắc đại số, thay trực tiếp với hàm sơ cấp, và định lý kẹp khi hàm dao động.

## Câu hỏi kiểm tra

Câu 1: $\displaystyle \lim_{x \to 3} \frac{x^2 - 1}{x + 1}$ bằng bao nhiêu?
A. $4$
B. $2$
C. $8$
D. Không tồn tại
Đáp án: B
Giải thích: Hàm liên tục tại $x = 3$ nên thay trực tiếp: $\dfrac{9 - 1}{3 + 1} = 2$.

Câu 2: Cho $f(x) = x + 1$ khi $x < 1$ và $f(x) = 3x$ khi $x \ge 1$. Kết luận nào đúng về $\displaystyle \lim_{x \to 1} f(x)$?
A. Bằng $2$
B. Bằng $3$
C. Không tồn tại
D. Bằng $1$
Đáp án: C
Giải thích: Giới hạn trái bằng $1 + 1 = 2$, giới hạn phải bằng $3 \cdot 1 = 3$. Hai giới hạn một phía khác nhau.

Câu 3: $\displaystyle \lim_{x \to 0^-} \frac{1}{x}$ bằng gì?
A. $-\infty$
B. $+\infty$
C. $0$
D. $1$
Đáp án: A
Giải thích: Khi $x$ âm và tiến về $0$, $\dfrac{1}{x}$ âm và có độ lớn tăng không bị chặn.

Câu 4: $\displaystyle \lim_{x \to 0} x \sin\frac{1}{x}$ bằng bao nhiêu?
A. $1$
B. Không tồn tại
C. $+\infty$
D. $0$
Đáp án: D
Giải thích: $-|x| \le x \sin\frac{1}{x} \le |x|$ và $|x| \to 0$, nên theo định lý kẹp giới hạn bằng $0$.
